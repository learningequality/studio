import assessmentItem from '../index';
import client from 'shared/client';
import { AssessmentItemTypes } from 'shared/constants';
import { CHANGE_TYPES, TABLE_NAMES } from 'shared/data/constants';
import db from 'shared/data/db';
import { AssessmentItem, uuid4 } from 'shared/data/resources';
import storeFactory from 'shared/vuex/baseStore';

describe('loadAssessmentItems', () => {
  const fetchCollectionMock = AssessmentItem.fetchCollection;
  let store;
  let cached;

  function question(contentnode = uuid4()) {
    return {
      contentnode,
      assessment_id: uuid4(),
      type: AssessmentItemTypes.QTI,
      raw_data: 'cached',
    };
  }

  async function seed(...rows) {
    if (rows.length) {
      const pending = new Set(rows.map(row => row.assessment_id));
      const delivered = new Promise(resolve => {
        const listener = changes => {
          changes.forEach(change => {
            if (
              change.table === TABLE_NAMES.ASSESSMENTITEM &&
              change.type === CHANGE_TYPES.CREATED
            ) {
              pending.delete(change.obj.assessment_id);
            }
          });
          if (!pending.size) {
            db.on('changes').unsubscribe(listener);
            resolve();
          }
        };
        db.on('changes', listener);
      });
      await AssessmentItem.table.bulkPut(rows);
      await delivered;
    }
    store = storeFactory({
      modules: {
        assessmentItem: { ...assessmentItem },
      },
    });
  }

  function load(...ids) {
    return store.dispatch('assessmentItem/loadAssessmentItems', {
      contentnode__in: ids.length ? ids : [cached.contentnode],
    });
  }

  function serverReturns(...data) {
    client.get.mockResolvedValueOnce({ data });
  }

  function deferResponse() {
    let finish;
    const response = new Promise(resolve => {
      finish = resolve;
    });
    client.get.mockReturnValueOnce(response);
    return finish;
  }

  async function recordFirstLoad() {
    serverReturns(cached);
    await load();
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 6000);
    client.get.mockClear();
  }

  function items(node = cached.contentnode) {
    return store.getters['assessmentItem/getAssessmentItems'](node);
  }

  beforeEach(() => {
    delete AssessmentItem.fetchCollection;
    client.get.mockReset();
    cached = question();
  });

  afterEach(async () => {
    AssessmentItem.fetchCollection = fetchCollectionMock;
    jest.restoreAllMocks();
    await AssessmentItem.table.clear();
  });

  it('commits fresh QTI data on first load and preserves unsent rows without recording changes', async () => {
    const unsent = question(cached.contentnode);
    await seed(cached, unsent);
    const finish = deferResponse();
    const loading = load();
    expect(items()).toEqual([]);
    finish({ data: [{ ...cached, raw_data: 'server' }] });
    await loading;

    expect(items()).toEqual([expect.objectContaining({ raw_data: 'server' })]);
    expect(await AssessmentItem.table.count()).toBe(2);
    expect(await db[TABLE_NAMES.CHANGES_TABLE].count()).toBe(0);
  });

  it.each([AssessmentItemTypes.QTI, AssessmentItemTypes.PERSEUS_QUESTION])(
    'returns cached %s items while the refresh is pending',
    async type => {
      cached.type = type;
      await seed(cached);
      await recordFirstLoad();
      client.get.mockReturnValueOnce(new Promise(() => {}));

      await expect(load()).resolves.toEqual([expect.objectContaining(cached)]);
      expect(client.get).toHaveBeenCalledTimes(1);
    },
  );

  it('commits the full server result without exposing a legacy cached row', async () => {
    const legacy = { ...question(cached.contentnode), type: 'single_selection' };
    await seed(cached, legacy);
    await recordFirstLoad();
    let finish;
    const response = new Promise(resolve => {
      finish = resolve;
    });
    const requested = new Promise(resolve => {
      client.get.mockImplementationOnce(() => {
        resolve();
        return response;
      });
    });
    const loading = load();
    await requested;
    expect(items()).toEqual([expect.objectContaining(cached)]);
    finish({
      data: [
        { ...cached, raw_data: 'server' },
        { ...legacy, type: AssessmentItemTypes.QTI, raw_data: 'converted' },
      ],
    });
    await loading;

    expect(items()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ assessment_id: cached.assessment_id, raw_data: 'server' }),
        expect.objectContaining({
          ...legacy,
          type: AssessmentItemTypes.QTI,
          raw_data: 'converted',
        }),
      ]),
    );
    expect(client.get).toHaveBeenCalledTimes(1);
  });

  it('loads all selected exercises together when one is new', async () => {
    const other = question();
    await seed(cached, other);
    await recordFirstLoad();
    serverReturns({ ...cached, raw_data: 'first' }, { ...other, raw_data: 'second' });

    await load(cached.contentnode, other.contentnode);

    expect(client.get).toHaveBeenCalledTimes(1);
    expect(client.get).toHaveBeenCalledWith(AssessmentItem.collectionUrl(), {
      params: { contentnode__in: [cached.contentnode, other.contentnode] },
    });
    expect(items()[0].raw_data).toBe('first');
    expect(items(other.contentnode)[0].raw_data).toBe('second');
  });

  it('retries a failed legacy refresh even if another tab caches QTI', async () => {
    cached.type = 'single_selection';
    await seed(cached);
    await recordFirstLoad();
    client.get.mockRejectedValueOnce(new Error('offline'));
    await load();
    await AssessmentItem.table.put({ ...cached, type: AssessmentItemTypes.QTI });
    serverReturns({ ...cached, type: AssessmentItemTypes.QTI, raw_data: 'server' });
    await load();
    expect(items()[0].raw_data).toBe('server');
  });

  it('uses the cache after a failed first load and retries on the next open', async () => {
    await seed(cached);
    client.get.mockRejectedValueOnce(new Error('offline'));

    await load();
    expect(items()).toEqual([expect.objectContaining(cached)]);

    serverReturns({ ...cached, raw_data: 'server' });
    await load();
    expect(client.get).toHaveBeenCalledTimes(2);
    expect(items()).toEqual([expect.objectContaining({ raw_data: 'server' })]);
  });

  it('loads a scalar contentnode filter', async () => {
    await seed(cached);
    serverReturns(cached);

    await expect(
      store.dispatch('assessmentItem/loadAssessmentItems', { contentnode__in: cached.contentnode }),
    ).resolves.toEqual([expect.objectContaining(cached)]);
  });

  it('uses the retry response when a failed first load has no cached items', async () => {
    await seed();
    client.get.mockRejectedValueOnce(new Error('offline'));
    serverReturns(cached);

    await expect(load()).resolves.toEqual([expect.objectContaining(cached)]);
    expect(client.get).toHaveBeenCalledTimes(2);

    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 6000);
    const finish = deferResponse();
    try {
      await expect(load()).resolves.toEqual([expect.objectContaining(cached)]);
      expect(client.get).toHaveBeenCalledTimes(3);
    } finally {
      finish({ data: [cached] });
    }
  });

  it('propagates the load error when the cache is empty and both requests fail', async () => {
    await seed();
    const error = new Error('offline');
    client.get.mockRejectedValue(error);

    await expect(load()).rejects.toBe(error);
    expect(client.get).toHaveBeenCalledTimes(2);
    expect(items()).toEqual([]);
  });

  it('reads edits made while a legacy refresh is pending after the request fails', async () => {
    const legacy = { ...question(cached.contentnode), type: 'single_selection' };
    await seed(cached, legacy);
    await recordFirstLoad();
    let reject;
    const response = new Promise((resolve, rejectResponse) => {
      reject = rejectResponse;
    });
    const requested = new Promise(resolve => {
      client.get.mockImplementationOnce(() => {
        resolve();
        return response;
      });
    });
    const loading = load();
    await requested;
    await AssessmentItem.table.put({ ...cached, raw_data: 'edited' });
    reject(new Error('offline'));

    await loading;
    expect(items()).toContainEqual(expect.objectContaining({ raw_data: 'edited' }));
  });

  it('uses the cache when refreshing legacy items fails', async () => {
    const legacy = { ...question(cached.contentnode), type: 'single_selection' };
    await seed(cached, legacy);
    await recordFirstLoad();
    client.get.mockRejectedValue(new Error('offline'));

    await load();

    expect(items()).toEqual(expect.arrayContaining([expect.objectContaining(legacy)]));
    expect(client.get).toHaveBeenCalledTimes(1);
  });
});
