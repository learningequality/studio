import VueRouter from 'vue-router';
import { Workbox } from 'workbox-window';

import startApp from '../app';
import { CURRENT_USER } from 'shared/data/constants';
import { Session } from 'shared/data/resources';
import { resetDB } from 'shared/data';
import { syncStrandedChanges } from 'shared/data/serverSync';
import storeFactory from 'shared/vuex/baseStore';

jest.mock('shared/data');
jest.mock('shared/data/serverSync');
jest.mock('workbox-window');

const router = new VueRouter();

const USER_1 = { id: 0 };
const USER_2 = { id: 1 };

describe('startApp', () => {
  let store;
  let cleanup;

  beforeEach(() => {
    jest.clearAllMocks();
    store = storeFactory();
  });

  afterEach(async () => {
    global.user = undefined;
    await Session.table.clear();
    if (cleanup) {
      cleanup();
    }
    cleanup = undefined;
  });

  describe('for a guest', () => {
    beforeEach(() => {
      global.user = undefined;
    });

    describe('if there is no current user saved in a session', () => {
      beforeEach(async () => {
        const sessionTable = await Session.table.toArray();
        expect(sessionTable).toEqual([]);
      });

      it("the client database shouldn't be reset", async () => {
        cleanup = await startApp({ router, store });
        expect(resetDB).not.toHaveBeenCalled();
      });
    });

    describe('if there is a current user saved in a session', () => {
      beforeEach(async () => {
        await Session.table.put({ ...USER_1, CURRENT_USER });

        const sessionTable = await Session.table.toArray();
        expect(sessionTable).toEqual([{ ...USER_1, CURRENT_USER }]);
      });

      it('the client database should be reset', async () => {
        cleanup = await startApp({ router, store });
        expect(resetDB).toHaveBeenCalledTimes(1);
      });

      it("shouldn't sync stranded changes", async () => {
        cleanup = await startApp({ router, store });
        expect(syncStrandedChanges).not.toHaveBeenCalled();
      });
    });
  });

  describe('for a regular user', () => {
    beforeEach(() => {
      global.user = USER_1;
    });

    describe('if there is no current user saved in a session', () => {
      beforeEach(async () => {
        const sessionTable = await Session.table.toArray();
        expect(sessionTable).toEqual([]);
      });

      it("the client database shouldn't be reset", async () => {
        cleanup = await startApp({ router, store });
        expect(resetDB).not.toHaveBeenCalled();
      });
    });

    describe('if there is the same current user saved in a session', () => {
      beforeEach(async () => {
        await Session.table.put({ ...USER_1, CURRENT_USER });

        const sessionTable = await Session.table.toArray();
        expect(sessionTable).toEqual([{ ...USER_1, CURRENT_USER }]);
      });

      it("the client database shouldn't be reset", async () => {
        cleanup = await startApp({ router, store });
        expect(resetDB).not.toHaveBeenCalled();
      });

      it('should sync stranded changes', async () => {
        cleanup = await startApp({ router, store });
        expect(syncStrandedChanges).toHaveBeenCalledTimes(1);
      });
    });

    describe('if there is a different current user saved in a session', () => {
      beforeEach(async () => {
        await Session.table.put({ ...USER_2, CURRENT_USER });

        const sessionTable = await Session.table.toArray();
        expect(sessionTable).toEqual([{ ...USER_2, CURRENT_USER }]);
      });

      it('the client database should be reset', async () => {
        cleanup = await startApp({ router, store });
        expect(resetDB).toHaveBeenCalledTimes(1);
      });

      it('should sync stranded changes only after the reset', async () => {
        cleanup = await startApp({ router, store });
        expect(resetDB.mock.invocationCallOrder[0]).toBeLessThan(
          syncStrandedChanges.mock.invocationCallOrder[0],
        );
      });
    });
  });

  describe('when service worker registration fails', () => {
    let originalServiceWorker;

    beforeEach(() => {
      global.user = USER_1;
      originalServiceWorker = navigator.serviceWorker;
      Object.defineProperty(navigator, 'serviceWorker', {
        value: {},
        configurable: true,
      });
      Workbox.mockImplementation(() => ({
        register: () => Promise.reject(new Error('registration failed')),
        addEventListener: jest.fn(),
      }));
    });

    afterEach(() => {
      Object.defineProperty(navigator, 'serviceWorker', {
        value: originalServiceWorker,
        configurable: true,
      });
    });

    it('still finishes starting the app instead of hanging', async () => {
      cleanup = await startApp({ router, store });
      expect(cleanup).toEqual(expect.any(Function));
    });
  });
});
