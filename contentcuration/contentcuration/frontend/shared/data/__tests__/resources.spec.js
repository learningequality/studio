import { UpdatedDescendantsChange } from '../changes';
import { ViewerM2M, ChannelUser, Channel, ContentNode, TreeResource } from '../resources';
import db from 'shared/data/db';
import {
  CHANGE_TYPES,
  PAGINATION_TABLE,
  RELATIVE_TREE_POSITIONS,
  TABLE_NAMES,
} from 'shared/data/constants';
import { ContentKindsNames } from 'shared/leUtils/ContentKinds';
import { mockChannelScope, resetMockChannelScope } from 'shared/utils/testing';
import client from 'shared/client';
import urls from 'shared/urls';

const CLIENTID = 'test-client-id';

const parentId = 'test-parent-id';
const childId = 'test-child-id';
const grandchildId = 'test-grandchild-id';

const contentNodes = [
  {
    id: parentId,
    title: 'test-title-1',
    kind: ContentKindsNames.TOPIC,
  },
  {
    id: childId,
    title: 'test-title-2',
    parent: parentId,
    kind: ContentKindsNames.TOPIC,
  },
  {
    id: grandchildId,
    title: 'test-title-3',
    parent: childId,
    kind: ContentKindsNames.VIDEO,
  },
];

describe('Resources', () => {
  const channel_id = 'test-123';
  beforeEach(async () => {
    await db[TABLE_NAMES.CONTENTNODE].clear();
    await db[TABLE_NAMES.CHANGES_TABLE].clear();
    await mockChannelScope(channel_id);

    await Promise.all(contentNodes.map(node => db[TABLE_NAMES.CONTENTNODE].add(node)));
  });

  afterEach(async () => {
    await resetMockChannelScope();
  });

  describe('ContentNode resource', () => {
    describe('Updated descendants changes', () => {
      const saveChange = async (changes, key = parentId) => {
        const change = new UpdatedDescendantsChange({
          key,
          table: TABLE_NAMES.CONTENTNODE,
          changes,
          source: CLIENTID,
        });

        const rev = await change.saveChange();
        return rev;
      };

      it('should get empty array if no data is passed', async () => {
        await saveChange({ lang: 'en' });

        const inheritedChanges = await ContentNode.getInheritedChanges([]);
        expect(inheritedChanges).toEqual([]);
      });

      it('should get empty array if no descendants changes have been made', async () => {
        const inheritedChanges = await ContentNode.getInheritedChanges([contentNodes[2]]);
        expect(inheritedChanges).toEqual([]);
      });

      it('should get empty array if no descendants changes have been made to the correct ascendants', async () => {
        await saveChange({ lang: 'en' }, 'test-123');
        const inheritedChanges = await ContentNode.getInheritedChanges([contentNodes[2]]);
        expect(inheritedChanges).toEqual([]);
      });

      it('should return the inherited changes for children', async () => {
        const rev = await saveChange({ lang: 'en' });
        const inheritedChanges = await ContentNode.getInheritedChanges([contentNodes[1]]);
        expect(inheritedChanges.length).toEqual(1);
        expect(inheritedChanges[0].rev).toEqual(rev);
      });

      it('should return the inherited changes for descendants', async () => {
        const rev = await saveChange({ lang: 'en' });
        const inheritedChanges = await ContentNode.getInheritedChanges([contentNodes[2]]);
        expect(inheritedChanges.length).toEqual(1);
        expect(inheritedChanges[0].rev).toEqual(rev);
      });

      it('descendants should inherit changes as "UPDATED" type of change for themsleves', async () => {
        await saveChange({ lang: 'en' });
        const [change] = await ContentNode.getInheritedChanges([contentNodes[2]]);
        expect(change.type).toEqual(CHANGE_TYPES.UPDATED);
        expect(change.key).toEqual(contentNodes[2].id);
      });

      it('should return multiple inherited changes', async () => {
        const revs = await Promise.all([saveChange({ lang: 'en' }), saveChange({ lang: 'es' })]);
        const inheritedChanges = await ContentNode.getInheritedChanges([contentNodes[1]]);
        expect(inheritedChanges.length).toEqual(revs.length);
        expect(inheritedChanges.map(change => change.rev)).toEqual(revs);
      });

      it('should return the inherited changes for multiple descendants', async () => {
        const rev = await saveChange({ lang: 'en' });
        const inheritedChanges = await ContentNode.getInheritedChanges([
          contentNodes[1],
          contentNodes[2],
        ]);
        expect(inheritedChanges.length).toEqual(2);

        const [first, second] = inheritedChanges;
        expect(first.rev).toEqual(rev);
        expect(second.rev).toEqual(rev);
        expect(first.key).toEqual(contentNodes[1].id);
        expect(second.key).toEqual(contentNodes[2].id);
      });

      it('should return the inherited changes from multiple ascendants', async () => {
        const revs = await Promise.all([
          saveChange({ lang: 'en' }, parentId),
          saveChange({ lang: 'es' }, childId),
        ]);
        const inheritedChanges = await ContentNode.getInheritedChanges([contentNodes[2]]);
        expect(inheritedChanges.length).toEqual(revs.length);
        expect(inheritedChanges.map(change => change.rev)).toEqual(revs);
      });
    });

    describe('Update descendants', () => {
      const changes = { lang: 'en' };
      it('should update the parent itself', async () => {
        await ContentNode.updateDescendants(parentId, changes);
        const node = await db[TABLE_NAMES.CONTENTNODE].get(parentId);
        expect(node).toEqual(expect.objectContaining(changes));
      });

      it('should update the children', async () => {
        await ContentNode.updateDescendants(parentId, changes);
        const node = await db[TABLE_NAMES.CONTENTNODE].get(childId);
        expect(node).toEqual(expect.objectContaining(changes));
      });

      it('should update the descendants', async () => {
        await ContentNode.updateDescendants(parentId, changes);
        const node = await db[TABLE_NAMES.CONTENTNODE].get(grandchildId);
        expect(node).toEqual(expect.objectContaining(changes));
      });

      it('shouldnt update other nodes', async () => {
        await ContentNode.updateDescendants('test-123', changes);
        const node = await db[TABLE_NAMES.CONTENTNODE].get(parentId);
        expect(node.language).not.toEqual(changes.lang);
      });

      it('should save a new UPDATED DESCENDANTS change', async () => {
        await ContentNode.updateDescendants(parentId, changes);

        const change = await db[TABLE_NAMES.CHANGES_TABLE]
          .where({
            type: CHANGE_TYPES.UPDATED_DESCENDANTS,
          })
          .first();
        expect(change).toBeDefined();
        expect(change.key).toEqual(parentId);
        expect(change.mods).toEqual(changes);
      });
    });
    it('should place a new last child after children that are not loaded yet', async () => {
      const rootId = 'test-partly-loaded-root-id';
      const parent = {
        id: 'test-partly-loaded-parent-id',
        root_id: rootId,
        lft: 1,
        total_count: 10,
        title: 'test-parent',
        kind: ContentKindsNames.TOPIC,
      };
      const loadedChildren = [2, 4].map(lft => ({
        id: `${parent.id}-child-${lft}`,
        parent: parent.id,
        root_id: rootId,
        lft,
        title: `test-child-${lft}`,
        kind: ContentKindsNames.TOPIC,
      }));
      await db[TABLE_NAMES.CONTENTNODE].bulkPut([parent, ...loadedChildren]);

      const lft = await ContentNode.resolveTreeInsert(
        {
          id: 'test-new-folder-id',
          target: parent.id,
          position: RELATIVE_TREE_POSITIONS.LAST_CHILD,
          isCreate: true,
        },
        ({ payload }) => payload.lft,
      );

      // The server places it after all 10 descendants, whose lft values all end below 21
      expect(lft).toBeGreaterThan(20);
    });

    describe('Paginated where', () => {
      const maxResults = 3;

      const makePage = parent => {
        const results = [1, 2, 3].map(lft => ({
          id: `${parent}-child-${lft}`,
          parent,
          lft,
          title: `test-child-${lft}`,
          kind: ContentKindsNames.TOPIC,
        }));
        return {
          results,
          more: { parent, max_results: maxResults, ordering: 'lft', lft__gt: maxResults },
        };
      };

      const mockPage = (parent, { hasMore = true } = {}) => {
        const page = makePage(parent);
        const more = hasMore ? page.more : null;
        jest
          .spyOn(client, 'get')
          .mockResolvedValue({ data: { results: page.results, more, count: 10 } });
        return { ...page, more };
      };

      // Loads a page the way loadChildren does, without an explicit ordering
      const loadPage = parent =>
        ContentNode.where({ parent, max_results: maxResults, ordering: null });

      beforeEach(async () => {
        await db[PAGINATION_TABLE].clear();
        // Test setup stubs out fetching for every resource, but saving pagination only happens
        // inside the real fetchCollection
        jest
          .spyOn(ContentNode, 'fetchCollection')
          .mockImplementation(params =>
            TreeResource.prototype.fetchCollection.call(ContentNode, params),
          );
        ContentNode._requests = {};
      });

      afterEach(() => {
        // Restore by registry, since a failure in the hook above could leave a spy uninstalled
        jest.restoreAllMocks();
        ContentNode._requests = {};
      });

      it('should return the server "more" object when nothing is cached locally', async () => {
        const parent = 'test-uncached-parent-id';
        const { more } = mockPage(parent);

        const response = await ContentNode.where({ parent, max_results: maxResults });

        expect(response.more).toEqual(more);
      });

      it('should return the saved more obj when the cache holds exactly one full page', async () => {
        const parent = 'test-cached-parent-id';
        const { more } = mockPage(parent);

        await loadPage(parent);

        // One cached page is indistinguishable from a complete list locally, so the saved
        // pagination has to supply the more obj
        const response = await loadPage(parent);

        expect(response.results.map(node => node.id)).toEqual([
          `${parent}-child-1`,
          `${parent}-child-2`,
          `${parent}-child-3`,
        ]);
        expect(response.more).toEqual(more);
      });

      it('should not invent a more object when the server said there was nothing more', async () => {
        const parent = 'test-final-page-parent-id';
        mockPage(parent, { hasMore: false });

        await loadPage(parent);
        const response = await loadPage(parent);

        expect(response.results).toHaveLength(maxResults);
        expect(response.more).toBeNull();
      });

      it('should return the saved more obj even once children have been removed since it was saved', async () => {
        const parent = 'test-shrunken-parent-id';
        const { more } = mockPage(parent);

        await loadPage(parent);
        // Nothing invalidates saved pagination when children leave the parent. A more obj that
        // fetches nothing beats hiding children that are still there, so it stands until the
        // next fetch replaces it.
        await db[TABLE_NAMES.CONTENTNODE].delete(`${parent}-child-2`);
        await db[TABLE_NAMES.CONTENTNODE].delete(`${parent}-child-3`);

        const response = await loadPage(parent);

        expect(response.results).toHaveLength(1);
        expect(response.more).toEqual(more);
      });

      it('should share saved pagination between equivalent params built in a different order', async () => {
        const more = { parent: 'p', max_results: maxResults, ordering: 'lft', lft__gt: 3 };
        await ContentNode.savePagination(
          { ordering: 'lft', parent: 'p', max_results: maxResults },
          more,
        );

        const pagination = await ContentNode.loadPagination({
          parent: 'p',
          max_results: maxResults,
          ordering: 'lft',
        });

        expect(pagination.more).toEqual(more);
      });

      describe('when a cursor page has never been fetched but a later child is cached', () => {
        const parent = 'test-cursor-parent-id';
        const cursorParams = { parent, max_results: maxResults, ordering: 'lft', lft__gt: 3 };
        const serverResults = [4, 5, 6].map(lft => ({
          id: `${parent}-child-${lft}`,
          parent,
          lft,
          title: `test-child-${lft}`,
          kind: ContentKindsNames.TOPIC,
        }));
        const serverMore = { ...cursorParams, lft__gt: 6 };

        beforeEach(async () => {
          // e.g. a deep-linked node, or one the user just created
          await db[TABLE_NAMES.CONTENTNODE].put(serverResults[1]);
          jest
            .spyOn(client, 'get')
            .mockResolvedValue({ data: { results: serverResults, more: serverMore } });
        });

        afterEach(async () => {
          await db[TABLE_NAMES.CHANGES_TABLE].clear();
        });

        it('should return the server page instead of ending the list', async () => {
          const response = await ContentNode.where(cursorParams);

          expect(response.results.map(node => node.id)).toEqual(serverResults.map(n => n.id));
          expect(response.more).toEqual(serverMore);
        });

        it('should return the server page even with a pending change under the parent', async () => {
          await db[TABLE_NAMES.CHANGES_TABLE].add({
            table: TABLE_NAMES.CONTENTNODE,
            type: CHANGE_TYPES.CREATED,
            key: 'test-new-folder-id',
            obj: { id: 'test-new-folder-id', parent },
          });

          const response = await ContentNode.where(cursorParams);

          expect(response.more).toEqual(serverMore);
        });

        it('should keep a node created locally under the parent in the page', async () => {
          const created = {
            id: 'test-new-folder-id',
            parent,
            lft: 4.5,
            title: 'test-new-folder',
            kind: ContentKindsNames.TOPIC,
          };
          await db[TABLE_NAMES.CONTENTNODE].put(created);
          await db[TABLE_NAMES.CHANGES_TABLE].add({
            table: TABLE_NAMES.CONTENTNODE,
            type: CHANGE_TYPES.CREATED,
            key: created.id,
            obj: created,
          });

          const response = await ContentNode.where(cursorParams);

          expect(response.results.map(node => node.id)).toEqual([
            serverResults[0].id,
            created.id,
            serverResults[1].id,
          ]);
        });

        it('should leave out a node moved away locally that the server still lists', async () => {
          const target = {
            id: 'test-move-target-id',
            title: 'target',
            kind: ContentKindsNames.TOPIC,
            lft: 1,
          };
          const moved = { ...serverResults[0], parent: target.id };
          await db[TABLE_NAMES.CONTENTNODE].bulkPut([target, moved]);
          await db[TABLE_NAMES.CHANGES_TABLE].add({
            table: TABLE_NAMES.CONTENTNODE,
            type: CHANGE_TYPES.MOVED,
            key: moved.id,
            target: target.id,
            position: RELATIVE_TREE_POSITIONS.LAST_CHILD,
            parent: target.id,
          });

          const response = await ContentNode.where(cursorParams);

          expect(response.results.map(node => node.id)).toEqual([
            serverResults[1].id,
            serverResults[2].id,
          ]);
        });

        it('should return the local page if the server page cannot be fetched', async () => {
          client.get.mockRejectedValue(new Error('Network Error'));

          const response = await ContentNode.where(cursorParams);

          expect(response.results.map(node => node.id)).toEqual([serverResults[1].id]);
          expect(response.more).toBeNull();
        });
      });

      it('should send one request for equivalent params built in a different order', async () => {
        const parent = 'test-request-cache-parent-id';
        mockPage(parent);
        client.get.mockClear();

        await ContentNode.fetchCollection({ parent, max_results: maxResults, ordering: 'lft' });
        await ContentNode.fetchCollection({ ordering: 'lft', max_results: maxResults, parent });

        expect(client.get).toHaveBeenCalledTimes(1);
      });
    });

    describe('ChannelUser resource', () => {
      const testChannelId = 'test-channel-id';
      const testUserId = 'test-user-id';

      beforeEach(async () => {
        await db[TABLE_NAMES.VIEWER_M2M].clear();
        await db[TABLE_NAMES.CHANNEL].clear();
        jest.spyOn(client, 'delete').mockResolvedValue({});
        jest.spyOn(Channel.table, 'delete').mockResolvedValue(true);
        jest.spyOn(urls, 'channeluser_remove_self').mockReturnValue(`fake_url_for_${testUserId}`);
      });

      afterEach(() => {
        client.delete.mockRestore();
        Channel.table.delete.mockRestore();
        urls.channeluser_remove_self.mockRestore();
      });

      it('should remove the user from the ViewerM2M table when removeViewer is called', async () => {
        await ViewerM2M.add({ user: testUserId, channel: testChannelId });
        let viewer = await ViewerM2M.get([testUserId, testChannelId]);
        expect(viewer).toBeTruthy();

        await ChannelUser.removeViewer(testChannelId, testUserId);

        viewer = await ViewerM2M.get([testUserId, testChannelId]);
        expect(viewer).toBeUndefined();
        expect(client.delete).toHaveBeenCalledWith(urls.channeluser_remove_self(testUserId), {
          params: { channel_id: testChannelId },
        });
      });

      it('should call Channel.table.delete(channel) when removeViewer is called', async () => {
        await ViewerM2M.add({ user: testUserId, channel: testChannelId });
        const viewer = await ViewerM2M.get([testUserId, testChannelId]);
        expect(viewer).toBeTruthy();
        await ChannelUser.removeViewer(testChannelId, testUserId);
        expect(Channel.table.delete).toHaveBeenCalledWith(testChannelId);
      });

      it('should handle error from client.delete when removeViewer is called', async () => {
        jest.spyOn(client, 'delete').mockRejectedValue(new Error('error deleting'));
        await ViewerM2M.add({ user: testUserId, channel: testChannelId });
        await expect(ChannelUser.removeViewer(testChannelId, testUserId)).rejects.toThrow(
          'error deleting',
        );
      });
    });
  });
});
