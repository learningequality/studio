import { fireEvent, render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { defineComponent, nextTick, ref } from 'vue';
import VueRouter from 'vue-router';
import { useClickOutside } from '../TipTapEditor/composables/useClickOutside';

/**
 * Stands in for the editor: `isFocused` plays the editor content's focus, which the
 * tests move by hand, and `hasFocusWithin` follows real focus in the container, as the
 * editor's does. The menu trigger marks itself open the way KDropdownMenu does. The
 * dialog trigger stands in for content, such as a node view, whose popup renders outside.
 */
function renderHarness({ editing = true, isInsideBoundary } = {}) {
  const isFocused = ref(false);
  const syncContent = jest.fn();
  const close = jest.fn();
  const leave = jest.fn();
  const { updateProps, unmount } = render(
    defineComponent({
      setup(props) {
        const container = ref(null);
        const hasFocusWithin = ref(false);
        useClickOutside({
          container,
          isFocused,
          hasFocusWithin,
          isEditing: () => props.editing,
          isInsideBoundary,
          syncContent,
          close,
          leave,
        });
        const handleFocusout = event => {
          hasFocusWithin.value = container.value.contains(event.relatedTarget);
        };
        // Used by the string template below, which the lint rule cannot read.
        // eslint-disable-next-line vue/no-unused-properties
        return { container, hasFocusWithin, handleFocusout };
      },
      props: {
        editing: { type: Boolean, default: true },
        // eslint-disable-next-line vue/no-unused-properties
        menuOpen: { type: Boolean, default: false },
        // eslint-disable-next-line vue/no-unused-properties
        dialogOpen: { type: Boolean, default: false },
      },
      template: `<div>
        <div ref="container" @focusin="hasFocusWithin = true" @focusout="handleFocusout">
          <button>Inside</button>
          <button aria-haspopup="menu" :aria-expanded="String(menuOpen)">Menu</button>
          <p><button aria-haspopup="dialog" :aria-expanded="String(dialogOpen)">Chip</button></p>
        </div>
        <button>Outside</button>
        <button data-testid="save">Save</button>
        <div @click.stop><button>Stopped</button></div>
      </div>`,
    }),
    { props: { editing }, routes: new VueRouter() },
  );

  const blur = async () => {
    isFocused.value = true;
    await nextTick();
    isFocused.value = false;
    await nextTick();
  };
  return { updateProps, unmount, isFocused, syncContent, close, leave, blur };
}

const button = name => screen.getByRole('button', { name });

describe('useClickOutside', () => {
  describe('closing on a click', () => {
    it('closes on a click outside, which syncs the content itself', async () => {
      const user = userEvent.setup();
      const { close, syncContent } = renderHarness();

      await user.click(button('Outside'));

      expect(close).toHaveBeenCalledTimes(1);
      expect(syncContent).not.toHaveBeenCalled();
    });

    it('closes on a click outside that is stopped before it reaches the document', async () => {
      const user = userEvent.setup();
      const { close } = renderHarness();

      await user.click(button('Stopped'));

      expect(close).toHaveBeenCalledTimes(1);
    });

    describe('with a boundary', () => {
      const isInsideBoundary = target => target.dataset.testid === 'save';

      it('syncs and stays open on a click inside the boundary', async () => {
        const user = userEvent.setup();
        const { close, syncContent } = renderHarness({ isInsideBoundary });
        let syncsAtHandler;
        button('Save').addEventListener('click', () => {
          syncsAtHandler = syncContent.mock.calls.length;
        });

        await user.click(button('Save'));

        expect(syncsAtHandler).toBe(1);
        expect(close).not.toHaveBeenCalled();
      });

      it('closes on a click outside the boundary', async () => {
        const user = userEvent.setup();
        const { close } = renderHarness({ isInsideBoundary });

        await user.click(button('Outside'));

        expect(close).toHaveBeenCalledTimes(1);
      });
    });

    it('stays open on a click inside', async () => {
      const user = userEvent.setup();
      const { close } = renderHarness();

      await user.click(button('Inside'));

      expect(close).not.toHaveBeenCalled();
    });

    it('stays open on a click outside while one of its menus is open', async () => {
      const user = userEvent.setup();
      const { close, updateProps } = renderHarness();
      await updateProps({ menuOpen: true });

      await user.click(button('Outside'));

      expect(close).not.toHaveBeenCalled();
    });

    it('stays open on a click outside while a popup its content opened is open', async () => {
      const user = userEvent.setup();
      const { close, updateProps } = renderHarness();
      await updateProps({ dialogOpen: true });

      await user.click(button('Outside'));
      expect(close).not.toHaveBeenCalled();

      await updateProps({ dialogOpen: false });
      await user.click(button('Outside'));
      expect(close).toHaveBeenCalledTimes(1);
    });

    it('does not listen while not open for editing', async () => {
      const user = userEvent.setup();
      const { close } = renderHarness({ editing: false });

      await user.click(button('Outside'));

      expect(close).not.toHaveBeenCalled();
    });

    it('stops listening once it leaves edit mode', async () => {
      const user = userEvent.setup();
      const { close, updateProps } = renderHarness();
      await updateProps({ editing: false });

      await user.click(button('Outside'));

      expect(close).not.toHaveBeenCalled();
    });
  });

  describe('syncing on blur', () => {
    it('syncs on a blur without a press', async () => {
      const { syncContent, blur } = renderHarness();

      await blur();

      expect(syncContent).toHaveBeenCalledTimes(1);
    });

    it('holds the sync of a blur during a press until its click', async () => {
      const user = userEvent.setup();
      const { syncContent, close, blur } = renderHarness();

      await user.pointer({ keys: '[MouseLeft>]', target: button('Inside') });
      await blur();
      expect(syncContent).not.toHaveBeenCalled();

      await user.pointer({ keys: '[/MouseLeft]', target: button('Inside') });

      expect(syncContent).toHaveBeenCalledTimes(1);
      expect(close).not.toHaveBeenCalled();
    });

    it('drops the held sync when the click closes, as closing syncs', async () => {
      const user = userEvent.setup();
      const { syncContent, close, blur } = renderHarness();

      await user.pointer({ keys: '[MouseLeft>]', target: button('Outside') });
      await blur();
      await user.pointer({ keys: '[/MouseLeft]', target: button('Outside') });
      await new Promise(resolve => setTimeout(resolve));

      expect(close).toHaveBeenCalledTimes(1);
      expect(syncContent).not.toHaveBeenCalled();
    });

    // A tap may send no click (iOS on plain text), so its press ends at its pointerup, and a
    // blur after it syncs at once.
    it("syncs the blur that follows a tap's pointerup at once", async () => {
      const { syncContent, blur } = renderHarness();
      // This jsdom has no PointerEvent to carry a pointerType.
      const touch = type =>
        Object.assign(new Event(type, { bubbles: true }), { pointerType: 'touch' });
      document.dispatchEvent(touch('pointerdown'));
      document.dispatchEvent(touch('pointerup'));
      await new Promise(resolve => setTimeout(resolve));

      await blur();

      expect(syncContent).toHaveBeenCalledTimes(1);
    });

    it('syncs a held blur when the press opens a context menu', async () => {
      const user = userEvent.setup();
      const { syncContent, blur } = renderHarness();
      await user.pointer({ keys: '[MouseLeft>]', target: button('Inside') });
      await blur();

      await fireEvent.contextMenu(button('Inside'));
      await new Promise(resolve => setTimeout(resolve));

      expect(syncContent).toHaveBeenCalledTimes(1);
    });

    it('syncs a held blur after a press that ends without a click', async () => {
      const user = userEvent.setup();
      const { syncContent, blur } = renderHarness();

      await user.pointer({ keys: '[MouseLeft>]', target: button('Inside') });
      await blur();
      // A press that moves off its target and ends elsewhere, as when dragging.
      await user.pointer({ target: button('Outside') });
      document.dispatchEvent(new Event('pointercancel'));
      expect(syncContent).not.toHaveBeenCalled();

      await new Promise(resolve => setTimeout(resolve));

      expect(syncContent).toHaveBeenCalledTimes(1);
    });

    it('syncs a held blur when it leaves edit mode during the press', async () => {
      const user = userEvent.setup();
      const { syncContent, blur, updateProps } = renderHarness();
      await user.pointer({ keys: '[MouseLeft>]', target: button('Inside') });
      await blur();

      await updateProps({ editing: false });

      expect(syncContent).toHaveBeenCalledTimes(1);
    });

    it('syncs a held blur when it unmounts during the press', async () => {
      const user = userEvent.setup();
      const { syncContent, blur, unmount } = renderHarness();
      await user.pointer({ keys: '[MouseLeft>]', target: button('Inside') });
      await blur();

      unmount();

      expect(syncContent).toHaveBeenCalledTimes(1);
    });

    it('forgets a press when it leaves edit mode, so a later blur syncs at once', async () => {
      const user = userEvent.setup();
      const { syncContent, blur, updateProps } = renderHarness();
      await user.pointer({ keys: '[MouseLeft>]', target: button('Inside') });
      await updateProps({ editing: false });
      await user.pointer({ keys: '[/MouseLeft]', target: button('Inside') });
      await updateProps({ editing: true });

      await blur();

      expect(syncContent).toHaveBeenCalledTimes(1);
    });
  });
  describe('reporting that focus left', () => {
    const focusInside = async () => {
      button('Inside').focus();
      await nextTick();
    };

    it('reports when focus moves out of the editor', async () => {
      const { leave } = renderHarness();
      await focusInside();

      button('Outside').focus();
      await nextTick();

      expect(leave).toHaveBeenCalledTimes(1);
    });

    describe('when focus goes nowhere', () => {
      const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));

      it('does not report it when focus comes back within a frame', async () => {
        const { leave } = renderHarness();
        await focusInside();

        // As when a modal closes: its focused button goes, and the content takes focus a
        // frame later.
        button('Inside').blur();
        await nextTick();
        await focusInside();
        await nextFrame();

        expect(leave).not.toHaveBeenCalled();
      });

      it('reports it once focus is still out a frame later', async () => {
        const { leave } = renderHarness();
        await focusInside();

        button('Inside').blur();
        await nextTick();
        expect(leave).not.toHaveBeenCalled();
        await nextFrame();

        expect(leave).toHaveBeenCalledTimes(1);
      });

      it('counts it as gone into a popup that opens within that frame', async () => {
        const { leave, updateProps } = renderHarness();
        await focusInside();

        // As when an upload fails: its error opens after the spinner that had focus is gone.
        button('Inside').blur();
        await nextTick();
        await updateProps({ dialogOpen: true });
        await nextFrame();
        expect(leave).not.toHaveBeenCalled();
        await updateProps({ dialogOpen: false });
        await updateProps({ editing: false });

        expect(leave).toHaveBeenCalledTimes(1);
      });

      it('reports it when the editor stops editing before that frame', async () => {
        const { leave, updateProps } = renderHarness();
        await focusInside();
        button('Inside').blur();
        await nextTick();

        await updateProps({ editing: false });
        expect(leave).toHaveBeenCalledTimes(1);
        await nextFrame();

        expect(leave).toHaveBeenCalledTimes(1);
      });
    });

    it('reports after the sync of the blur that moved focus out', async () => {
      const { leave, syncContent, isFocused } = renderHarness();
      isFocused.value = true;
      await focusInside();

      isFocused.value = false;
      button('Outside').focus();
      await nextTick();

      expect(syncContent).toHaveBeenCalledTimes(1);
      expect(syncContent.mock.invocationCallOrder[0]).toBeLessThan(
        leave.mock.invocationCallOrder[0],
      );
    });

    it('does not report focus moving within the editor', async () => {
      const { leave } = renderHarness();
      await focusInside();

      button('Menu').focus();
      await nextTick();

      expect(leave).not.toHaveBeenCalled();
    });

    it('does not report focus moving into one of its open menus', async () => {
      const { leave, updateProps } = renderHarness();
      await focusInside();
      await updateProps({ menuOpen: true });

      // The menu renders outside the editor.
      button('Outside').focus();
      await nextTick();

      expect(leave).not.toHaveBeenCalled();
    });

    describe('when focus went into one of its menus', () => {
      // The menu renders outside the editor, and closes without moving focus back.
      const leaveIntoMenu = async updateProps => {
        await focusInside();
        await updateProps({ menuOpen: true });
        button('Outside').focus();
        await nextTick();
        await updateProps({ menuOpen: false });
      };

      it('reports once it leaves edit mode with focus still out', async () => {
        const { leave, updateProps } = renderHarness();
        await leaveIntoMenu(updateProps);

        await updateProps({ editing: false });

        expect(leave).toHaveBeenCalledTimes(1);
      });

      it('reports on a click outside once the menu has closed', async () => {
        const user = userEvent.setup();
        const { leave, updateProps } = renderHarness();
        await leaveIntoMenu(updateProps);

        await user.click(button('Outside'));

        expect(leave).toHaveBeenCalledTimes(1);
      });

      describe('and a click outside closes it', () => {
        const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
        // The click dismisses the menu, which closes before the next frame.
        const clickAway = async (user, updateProps, name) => {
          await focusInside();
          await updateProps({ menuOpen: true });
          button('Outside').focus();
          await nextTick();
          await user.click(button(name));
          await updateProps({ menuOpen: false });
        };

        it('reports it once focus is on the control clicked', async () => {
          const user = userEvent.setup();
          const { leave, close, updateProps } = renderHarness();

          await clickAway(user, updateProps, 'Save');
          expect(leave).not.toHaveBeenCalled();
          await nextFrame();

          expect(leave).toHaveBeenCalledTimes(1);
          // The click only dismissed the menu.
          expect(close).not.toHaveBeenCalled();
        });

        it('does not report it while focus is nowhere, as it may still come back', async () => {
          const user = userEvent.setup();
          const { leave, updateProps } = renderHarness();
          await focusInside();
          await updateProps({ menuOpen: true });
          button('Outside').focus();
          await nextTick();

          // Nothing there takes focus.
          await user.click(document.body);
          await updateProps({ menuOpen: false });
          await nextFrame();

          expect(leave).not.toHaveBeenCalled();
        });

        it('does not report it while the menu stays open', async () => {
          const user = userEvent.setup();
          const { leave, updateProps } = renderHarness();
          await focusInside();
          await updateProps({ menuOpen: true });
          button('Outside').focus();
          await nextTick();

          await user.click(button('Save'));
          await nextFrame();

          expect(leave).not.toHaveBeenCalled();
        });

        it('does not report it once focus is back in the editor', async () => {
          const user = userEvent.setup();
          const { leave, updateProps } = renderHarness();

          await clickAway(user, updateProps, 'Save');
          await focusInside();
          await nextFrame();

          expect(leave).not.toHaveBeenCalled();
        });
      });

      it('does not report once focus has come back', async () => {
        const { leave, updateProps } = renderHarness();
        await leaveIntoMenu(updateProps);
        await focusInside();

        await updateProps({ editing: false });

        expect(leave).not.toHaveBeenCalled();
      });
    });

    it('does not report while not open for editing', async () => {
      const { leave } = renderHarness({ editing: false });
      await focusInside();

      button('Outside').focus();
      await nextTick();

      expect(leave).not.toHaveBeenCalled();
    });

    it('holds the report of a press until its click, after the click closes', async () => {
      const user = userEvent.setup();
      const { leave, close } = renderHarness();
      await focusInside();

      await user.pointer({ keys: '[MouseLeft>]', target: button('Outside') });
      expect(button('Outside')).toHaveFocus();
      expect(leave).not.toHaveBeenCalled();

      await user.pointer({ keys: '[/MouseLeft]', target: button('Outside') });

      expect(leave).toHaveBeenCalledTimes(1);
      expect(close.mock.invocationCallOrder[0]).toBeLessThan(leave.mock.invocationCallOrder[0]);
    });

    it('drops a held leave once focus is back by the end of the press', async () => {
      const { leave } = renderHarness();
      await focusInside();

      // As when a press in the content closes a modal: the modal takes its focused button with
      // it, and the content takes focus back before the click.
      await fireEvent.pointerDown(button('Inside'));
      button('Inside').blur();
      await nextTick();
      await focusInside();
      await fireEvent.pointerUp(button('Inside'));
      await fireEvent.click(button('Inside'));
      await new Promise(resolve => setTimeout(resolve));

      expect(leave).not.toHaveBeenCalled();
    });

    it('drops a held leave once focus is back a frame after the press', async () => {
      const { leave } = renderHarness();
      await focusInside();

      // As when a toolbar button closes a modal: the modal takes its focused button with it,
      // and the button's command puts focus back in the content after the click.
      await fireEvent.pointerDown(button('Inside'));
      button('Inside').blur();
      await nextTick();
      await fireEvent.pointerUp(button('Inside'));
      await fireEvent.click(button('Inside'));
      await focusInside();
      await new Promise(resolve => requestAnimationFrame(resolve));

      expect(leave).not.toHaveBeenCalled();
    });

    it('reports a held leave once focus is still out a frame after the press', async () => {
      const { leave } = renderHarness();
      await focusInside();

      await fireEvent.pointerDown(button('Inside'));
      button('Inside').blur();
      await nextTick();
      await fireEvent.pointerUp(button('Inside'));
      await fireEvent.click(button('Inside'));
      await new Promise(resolve => requestAnimationFrame(resolve));

      expect(leave).toHaveBeenCalledTimes(1);
    });

    it('reports a held leave at once when it unmounts during the press', async () => {
      const { leave, unmount } = renderHarness();
      await focusInside();
      await fireEvent.pointerDown(button('Inside'));
      button('Inside').blur();
      await nextTick();

      unmount();

      expect(leave).toHaveBeenCalledTimes(1);
    });

    it('reports a held leave after a press that ends without a click', async () => {
      const user = userEvent.setup();
      const { leave } = renderHarness();
      await focusInside();
      await user.pointer({ keys: '[MouseLeft>]', target: button('Outside') });

      document.dispatchEvent(new Event('pointercancel'));
      await new Promise(resolve => setTimeout(resolve));

      expect(leave).toHaveBeenCalledTimes(1);
    });
  });
});
