/* global beforeAll, afterAll, beforeEach, afterEach */
import { Session } from 'shared/data/resources';

export function resetJestGlobal() {
  // This global object is bootstraped into channel_edit.html and is
  // assumed by the frontend code for it
  global.window.CHANNEL_EDIT_GLOBAL = {
    channel_id: '',
    channel_error: '',
  };
}

export async function mockChannelScope(channel_id) {
  // Function to allow setting the channel scope for use in testing
  // When we have upgraded to Jest 29, we can change this logic to
  // make a mock property instead of doing this swap in and out.
  Session._oldCurrentChannelId = Session.currentChannelId;
  Session.currentChannelId = channel_id;
  await Session.setChannelScope();
}

export async function resetMockChannelScope() {
  // Function to undo the above
  // when we have done the above suggested change, we can just reset the mock here.
  await Session.clearChannelScope();
  Session.currentChannelId = Session._oldCurrentChannelId;
  delete Session._oldCurrentChannelId;
}

/**
 * Tab into the component under test, entering backwards from a sentinel after it.
 *
 * Tabbing forward from the start of the document stops on the CSRF input the
 * shared Jest setup leaves at the top of the body.
 *
 * @param {import('@testing-library/user-event').UserEvent} user
 */
export async function tabIn(user) {
  const sentinel = document.body.appendChild(document.createElement('button'));
  sentinel.focus();
  await user.tab({ shift: true });
  sentinel.remove();
}

/**
 * Stub the layout APIs a focused ProseMirror editor needs, for the tests of the
 * enclosing `describe`, restoring them after. jsdom implements none of these, and
 * ProseMirror measures the selection to scroll it into view whenever the editor
 * takes focus.
 */
export function stubProseMirrorLayout() {
  const stubs = [
    [Range.prototype, 'getClientRects', () => []],
    [Range.prototype, 'getBoundingClientRect', () => ({ top: 0, bottom: 0, left: 0, right: 0 })],
    [Element.prototype, 'scrollIntoView', () => {}],
  ];
  const originals = stubs.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));

  beforeAll(() => {
    stubs.forEach(([target, key, stub]) => {
      target[key] = stub;
    });
  });

  afterAll(() => {
    stubs.forEach(([target, key], i) => {
      if (originals[i]) {
        Object.defineProperty(target, key, originals[i]);
      } else {
        delete target[key];
      }
    });
  });
}

/**
 * `userEvent.setup()` installs its own clipboard over this one.
 *
 * @returns {{ read: Function, write: Function }} The clipboard's content, as an object of
 *   text by MIME type; `read` resolves `null` while nothing is copied.
 */
export function stubClipboard() {
  let items;

  // jsdom's Blob has no `text()`.
  const readBlob = blob =>
    new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsText(blob);
    });

  beforeEach(() => {
    items = [];
    // ProseMirror's `pasteHTML` and `pasteText` construct one.
    global.ClipboardEvent = class ClipboardEvent extends Event {};
    global.ClipboardItem = class ClipboardItem {
      constructor(data) {
        this.types = Object.keys(data);
        this.getType = async type => ({ text: () => readBlob(data[type]) });
      }
    };
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        write: async written => {
          items = written;
        },
        read: async () => items,
      },
    });
  });

  afterEach(() => {
    delete global.ClipboardEvent;
    delete global.ClipboardItem;
    delete navigator.clipboard;
  });

  return {
    async read() {
      if (!items.length) return null;
      const [item] = items;
      const texts = await Promise.all(
        item.types.map(async type => [type, await (await item.getType(type)).text()]),
      );
      return Object.fromEntries(texts);
    },
    write(content) {
      const blobs = Object.entries(content).map(([type, text]) => [type, new Blob([text])]);
      items = [new ClipboardItem(Object.fromEntries(blobs))];
    },
  };
}
