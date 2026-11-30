import { screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { nextTick } from 'vue';
import VueRouter from 'vue-router';
import { editors, registry } from '../index';
import { QtiInteraction } from '../../constants';
import { blankInteraction } from '../../conversion/__tests__/questions';
import { qtiEditorStrings } from '../../qtiEditorStrings';
import { renderFocused } from './renderFocused';
import { CLOSE_CARD, renderExistingQuestion, renderNewQuestion } from './renderInCard';

jest.mock('shared/views/TipTapEditor/TipTapEditor/TipTapEditor');
jest.mock('kolibri-design-system/lib/composables/useKResponsiveWindow', () => {
  const { ref } = require('vue');
  return {
    __esModule: true,
    default: () => ({ windowIsSmall: ref(false), windowIsLarge: ref(true) }),
  };
});

/**
 * The card focuses an editor's question when it opens, through the editor's focus(), and
 * nothing else does: so every editor has to provide one.
 *
 * Every editor renders its messages through the card's reveal: none as a new question opens,
 * all once the card closes, and, where the question is required, only "Question is required"
 * once it is left. Which other field reveals which message is tested per editor.
 */

const QUESTION = '<p>Which planet is closest to the Sun?</p>';

describe('every interaction editor', () => {
  // Editors teleport their answer settings into the type selector's header. The target
  // outlives every editor: one teleported into a removed target never finishes unmounting.
  let settingsTarget;
  beforeAll(() => {
    settingsTarget = document.createElement('div');
    settingsTarget.id = 'settings-target';
    document.body.appendChild(settingsTarget);
  });
  afterAll(() => settingsTarget.remove());

  it.each(Object.keys(editors))(
    '%s opens and focuses its question when its card opens',
    async type => {
      const descriptor = registry[type];
      const [questionType] = descriptor.questionTypes;
      renderFocused(editors[type], {
        props: {
          mode: 'edit',
          questionType,
          // A question no other field holds, so the field with focus can only be the question's.
          interaction: descriptor.buildXML(
            { ...descriptor.parse('', []), prompt: QUESTION },
            questionType,
          ),
          teleportTargetId: 'settings-target',
        },
        routes: new VueRouter(),
      });
      // Opening the question re-renders it, and the rich text editor then takes focus.
      await nextTick();
      await nextTick();
      expect(document.activeElement).toHaveValue(QUESTION);
    },
  );

  // Every message, announced or not, such as a chip list's.
  const messages = () =>
    [...document.querySelectorAll('.validation-message')].map(message =>
      message.textContent.trim(),
    );

  // The card has opened once its question has focus.
  const opened = () => waitFor(() => expect(document.activeElement).toHaveValue(''));

  const blankProps = type => {
    const [questionType] = registry[type].questionTypes;
    return {
      mode: 'edit',
      questionType,
      interaction: blankInteraction(questionType),
      teleportTargetId: 'settings-target',
    };
  };

  // What the editor shows of a blank question with no card around it to hold any back.
  async function messagesWithoutCard(type) {
    const { unmount } = renderFocused(editors[type], {
      props: blankProps(type),
      routes: new VueRouter(),
    });
    await opened();
    const shown = messages();
    unmount();
    return shown;
  }

  describe('on a new question', () => {
    const renderNew = type =>
      renderNewQuestion(editors[type], {
        props: blankProps(type),
        routes: new VueRouter(),
      });

    it.each(Object.keys(editors))('%s shows no messages when it opens', async type => {
      renderNew(type);
      await opened();

      expect(messages()).toEqual([]);
    });

    // Inline choice and gap match ask for a passage instead, which their own specs test.
    const withQuestion = Object.keys(editors).filter(
      type => ![QtiInteraction.INLINE_CHOICE, QtiInteraction.GAP_MATCH].includes(type),
    );

    it.each(withQuestion)(
      '%s shows that the question is required once the author leaves it',
      async type => {
        const user = userEvent.setup();
        renderNew(type);
        await opened();

        await user.tab();

        expect(messages()).toEqual([qtiEditorStrings.errorPromptRequired$()]);
      },
    );

    it.each(Object.keys(editors))(
      '%s shows every message a question that is not new shows once its card closes',
      async type => {
        const user = userEvent.setup();
        const shownWhenNotNew = await messagesWithoutCard(type);
        renderNew(type);
        await opened();

        await user.click(screen.getByRole('button', { name: CLOSE_CARD }));

        expect(shownWhenNotNew).not.toEqual([]);
        expect(messages()).toEqual(shownWhenNotNew);
      },
    );
  });

  describe('on a question that is not new', () => {
    it.each(Object.keys(editors))('%s shows every message as soon as it opens', async type => {
      const shownWithoutCard = await messagesWithoutCard(type);
      renderExistingQuestion(editors[type], {
        props: blankProps(type),
        routes: new VueRouter(),
      });

      await opened();

      expect(shownWithoutCard).not.toEqual([]);
      expect(messages()).toEqual(shownWithoutCard);
    });
  });
});
