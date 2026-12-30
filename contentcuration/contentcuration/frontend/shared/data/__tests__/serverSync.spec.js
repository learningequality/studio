import { queueChange, debouncedSyncChanges, syncStrandedChanges } from '../serverSync';
import { CreatedChange } from '../changes';
import { changeRevs } from '../registry';
import db from '../db';
import { Channel, Session, Task } from 'shared/data/resources';
import client from 'shared/client';
import { CHANGE_TYPES, CHANGES_TABLE, CURRENT_USER, TABLE_NAMES } from 'shared/data/constants';
import { mockChannelScope, resetMockChannelScope } from 'shared/utils/testing';

async function makeChange(key, server_rev) {
  const rev = await new CreatedChange({
    key: String(key),
    table: TABLE_NAMES.CONTENTNODE,
    obj: { a: 1, b: 2 },
    source: 'test-source-id',
  }).saveChange();
  if (server_rev) {
    await db[CHANGES_TABLE].update(rev, { server_rev });
  }
  return rev;
}

describe('Debounce behaviour', () => {
  beforeEach(async () => {
    await Session.table.put({ id: 0, CURRENT_USER });
    client.post.mockReset();
    await mockChannelScope('test-123');
  });

  afterEach(async () => {
    await resetMockChannelScope();
  });

  it('should debounce sync changes', async () => {
    // Call queueChange multiple times quickly
    const change1 = await makeChange(1);
    const change2 = await makeChange(2);
    const change3 = await makeChange(3);

    queueChange(change1);
    queueChange(change2);
    queueChange(change3);

    // Wait for a short duration
    await debouncedSyncChanges();
    // Check that client.post was called only once
    expect(client.post).toHaveBeenCalledTimes(1);
  });
});

describe('syncStrandedChanges', () => {
  beforeEach(async () => {
    await db[CHANGES_TABLE].clear();
    await Session.table.put({ id: 0, CURRENT_USER });
    client.post.mockReset();
    await mockChannelScope('test-123');
  });

  afterEach(async () => {
    await resetMockChannelScope();
    await db[CHANGES_TABLE].clear();
  });

  it('should sync unsynced changes that were not queued on this page load', async () => {
    const rev = await makeChange(1);

    await syncStrandedChanges();

    expect(client.post).toHaveBeenCalledTimes(1);
    expect(client.post.mock.calls[0][1].changes.map(c => c.rev)).toEqual([rev]);
  });

  it('should keep changes queued during the request for the next sync', async () => {
    await makeChange(1);
    await makeChange(2);
    let queuedRev;
    client.post.mockImplementationOnce(async () => {
      queuedRev = await makeChange(3);
      changeRevs.push(queuedRev);
    });

    await syncStrandedChanges();
    await debouncedSyncChanges();

    expect(client.post).toHaveBeenCalledTimes(2);
    expect(client.post.mock.calls[1][1].changes.map(c => c.rev)).toEqual([queuedRev]);
  });

  it('should not make a request if every change is already synced', async () => {
    const rev = await makeChange(1);
    await db[CHANGES_TABLE].update(rev, { synced: true });

    await syncStrandedChanges();

    expect(client.post).not.toHaveBeenCalled();
  });
});

describe('ServerSync tests', () => {
  beforeEach(async () => {
    await Session.table.put({ id: 0, CURRENT_USER });
    client.post.mockReset();
    await mockChannelScope('test-123');
  });

  afterEach(async () => {
    await resetMockChannelScope();
    await db[CHANGES_TABLE].clear();
  });

  it('should handle allowed responses', async () => {
    const change1 = await makeChange(1);
    const change2 = await makeChange(2);
    const change3 = await makeChange(3);

    const allowed = [
      { rev: change1, server_rev: 100 },
      { rev: change2, server_rev: 200 },
      { rev: change3, server_rev: 300 },
    ];
    // Mock the client.post response for this specific test
    client.post.mockResolvedValue({
      data: {
        disallowed: [],
        allowed,
        returned: [],
        errors: [],
        successes: [],
        maxRevs: [],
        tasks: [],
      },
    });

    await debouncedSyncChanges();

    // Check that client.post was called only once
    expect(client.post).toHaveBeenCalledTimes(1);
    for (const allow of allowed) {
      const change = await db[CHANGES_TABLE].get(allow.rev);
      expect(change.server_rev).toEqual(allow.server_rev);
    }
  });
  it('should handle disallowed responses', async () => {
    const change1 = await makeChange(1);
    const change2 = await makeChange(2);
    const change3 = await makeChange(3);

    const disallowed = [{ rev: change1 }, { rev: change2 }, { rev: change3 }];

    client.post.mockResolvedValue({
      data: {
        disallowed,
        allowed: [],
        returned: [],
        errors: [],
        successes: [],
        maxRevs: [],
        tasks: [],
      },
    });

    await debouncedSyncChanges();

    expect(client.post).toHaveBeenCalledTimes(1);
    for (const disallow of disallowed) {
      const change = await db[CHANGES_TABLE].get(disallow.rev);
      expect(change.disallowed).toBe(true);
    }
  });

  it('should handle errors responses', async () => {
    const change1 = await makeChange(1, 100);
    const change2 = await makeChange(2, 200);
    const change3 = await makeChange(3, 300);

    const errors = [
      { rev: change1, server_rev: 100, errored: true },
      { rev: change2, server_rev: 200, errored: true },
      { rev: change3, server_rev: 300, errored: true },
    ];

    client.post.mockResolvedValue({
      data: {
        disallowed: [],
        allowed: [],
        returned: [],
        errors,
        successes: [],
        maxRevs: [],
        tasks: [],
      },
    });

    await debouncedSyncChanges();

    expect(client.post).toHaveBeenCalledTimes(1);
    for (const error of errors) {
      const change = await db[CHANGES_TABLE].get(error.rev);
      expect(change.errored).toBe(true);
    }
  });

  it('should handle successes responses', async () => {
    const change1 = await makeChange(1, 100);
    const change2 = await makeChange(2, 200);
    const change3 = await makeChange(3, 300);

    const successes = [
      { rev: change1, server_rev: 100 },
      { rev: change2, server_rev: 200 },
      { rev: change3, server_rev: 300 },
    ];

    client.post.mockResolvedValue({
      data: {
        disallowed: [],
        allowed: [],
        returned: [],
        errors: [],
        successes,
        maxRevs: [],
        tasks: [],
      },
    });

    await debouncedSyncChanges();

    expect(client.post).toHaveBeenCalledTimes(1);
    for (const s of successes) {
      const change = await db[CHANGES_TABLE].get(s.rev);
      expect(change).not.toBeDefined();
    }
  });

  it('should remove changes returned as applied from an earlier session', async () => {
    const rev = await makeChange(1, 100);
    const pendingRev = await makeChange(2, 200);
    await db[CHANGES_TABLE].where('rev').anyOf([rev, pendingRev]).modify({ synced: true });
    const { table, key, type, obj } = await db[CHANGES_TABLE].get(rev);

    client.post.mockResolvedValue({
      data: { changes: [{ table, key, type, obj, server_rev: 100 }] },
    });

    await debouncedSyncChanges();

    expect(client.post.mock.calls[0][1].unapplied_revs).toEqual([100, 200]);
    expect(await db[CHANGES_TABLE].toCollection().primaryKeys()).toEqual([pendingRev]);
  });

  it('should handle tasks responses', async () => {
    const tasks = [
      {
        task_id: 'task1',
        progress: 0,
        status: 'PENDING',
        channel_id: 'aaaaaaaaaaaaaaaaa-bbbbbbbbbbbbb-ccccccccccccc',
      },
      {
        task_id: 'task2',
        progress: 0,
        status: 'PENDING',
        channel_id: 'aaaaaaaaaaaaaaaaa-bbbbbbbbbbbbb-ccccccccccccc',
      },
      {
        task_id: 'task3',
        progress: 0,
        status: 'PENDING',
        channel_id: 'aaaaaaaaaaaaaaaaa-bbbbbbbbbbbbb-ccccccccccccc',
      },
    ];

    client.post.mockResolvedValue({
      data: {
        disallowed: [],
        allowed: [],
        returned: [],
        errors: [],
        successes: [],
        maxRevs: [],
        tasks,
      },
    });

    await debouncedSyncChanges();

    expect(client.post).toHaveBeenCalledTimes(1);
    for (const task of tasks) {
      const dbTask = await Task.get(task.task_id);
      expect(dbTask.status).toEqual(task.status);
    }
  });

  it('should not set unpublished_changes when response contains only unpublishable changes', async () => {
    const channelId = 'test-channel-unpublishable';
    await Channel.table.put({ id: channelId });

    client.post.mockResolvedValue({
      data: {
        disallowed: [],
        allowed: [],
        returned: [],
        errors: [],
        successes: [
          {
            channel_id: channelId,
            server_rev: 100,
            created_by_id: 'some-user-id',
            type: CHANGE_TYPES.UPDATED,
            unpublishable: true,
          },
        ],
        maxRevs: [],
        tasks: [],
      },
    });

    await debouncedSyncChanges();

    const channel = await Channel.table.get(channelId);
    expect(channel.unpublished_changes).not.toBe(true);

    // Manual clean up
    await Channel.table.delete(channelId);
  });
});
