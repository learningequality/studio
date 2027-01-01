import { waitFor } from '@testing-library/vue';
import assessmentItem from '../index';
import client from 'shared/client';
import { AssessmentItemTypes } from 'shared/constants';
import { TABLE_NAMES } from 'shared/data/constants';
import db from 'shared/data/db';
import { AssessmentItem, uuid4 } from 'shared/data/resources';
import Deferred from 'shared/utils/deferred';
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

  function legacyQuestion() {
    return { ...question(cached.contentnode), type: 'single_selection' };
  }

  async function seed(...rows) {
    await AssessmentItem.table.bulkPut(rows);
    store = storeFactory({
      modules: {
        assessmentItem: { ...assessmentItem, listeners: undefined },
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
    const response = new Deferred();
    client.get.mockReturnValueOnce(response.promise());
    return response;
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
    serverReturns({ ...cached, raw_data: 'server' });

    await load();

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
    const legacy = legacyQuestion();
    await seed(cached, legacy);
    await recordFirstLoad();
    const response = deferResponse();
    const loading = load();
    await waitFor(() => expect(client.get).toHaveBeenCalled());
    expect(items()).toEqual([expect.objectContaining(cached)]);
    response.resolve({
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
    await expect(load()).resolves.toEqual([expect.objectContaining(cached)]);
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

  describe('reopening within 5 seconds of the last request', () => {
    it('commits an edit made since when another item stays legacy', async () => {
      const legacy = legacyQuestion();
      await seed(cached, legacy);
      serverReturns(cached, legacy);
      await load();
      const edited = { ...cached, raw_data: 'edited' };
      await AssessmentItem.table.put(edited);

      await load();

      expect(client.get).toHaveBeenCalledTimes(1);
      expect(items()).toHaveLength(2);
      expect(items()).toContainEqual(expect.objectContaining(edited));
      expect(items()).toContainEqual(expect.objectContaining(legacy));
    });

    it('leaves out questions deleted since', async () => {
      await seed(cached);
      serverReturns(cached);
      await load();
      await AssessmentItem.table.delete([cached.contentnode, cached.assessment_id]);
      store.commit('assessmentItem/DELETE_ASSESSMENTITEM', cached);

      await expect(load()).resolves.toEqual([]);

      expect(client.get).toHaveBeenCalledTimes(1);
      expect(items()).toEqual([]);
    });
  });

  it('propagates the load error when the cache is empty and both requests fail', async () => {
    await seed();
    const error = new Error('offline');
    client.get.mockRejectedValue(error);

    await expect(load()).rejects.toBe(error);
    expect(client.get).toHaveBeenCalledTimes(2);
    expect(items()).toEqual([]);
  });
});
