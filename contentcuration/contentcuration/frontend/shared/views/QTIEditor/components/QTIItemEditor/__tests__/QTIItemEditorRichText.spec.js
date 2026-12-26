import fs from 'node:fs';
import path from 'node:path';
import VueRouter from 'vue-router';
import { fireEvent, render, screen, waitFor } from '@testing-library/vue';
import QTIItemEditor from '../index.vue';
import { AssessmentItemTypes } from '../../../constants';
import { qtiEditorStrings } from '../../../qtiEditorStrings';
import { CHOICE_ITEM_DOCUMENT_WITH_HINTS } from '../../../utils/testingFixtures';
import { stubProseMirrorLayout } from 'shared/utils/testing';

jest.mock('kolibri-design-system/lib/composables/useKResponsiveWindow', () => {
  const { ref } = require('vue');
  return {
    __esModule: true,
    default: () => ({ windowIsSmall: ref(false), windowIsLarge: ref(true) }),
  };
});

stubProseMirrorLayout();

const { closeBtnLabel$, editHintLabel$, hintsLabel$ } = qtiEditorStrings;

const CONVERTED_TEXT_ENTRY = fs.readFileSync(
  path.join(__dirname, '../../../../../../../tests/utils/qti/fixtures/input_question.xml'),
  'utf8',
);
const HINT_CATALOG = CHOICE_ITEM_DOCUMENT_WITH_HINTS.match(
  /<qti-catalog-info>[\s\S]*<\/qti-catalog-info>/,
)[0];

const openedEditor = container =>
  waitFor(() => {
    const editor = container.querySelector('.ProseMirror[contenteditable="true"]')?.editor;
    expect(editor).toBeDefined();
    return editor;
  });

it('keeps the placeholder of a converted text entry question when a hint is edited', async () => {
  const { container, emitted } = render(QTIItemEditor, {
    props: {
      item: {
        assessment_id: 'item-id',
        type: AssessmentItemTypes.QTI,
        raw_data: CONVERTED_TEXT_ENTRY.replace(
          '</qti-item-body>',
          `</qti-item-body>${HINT_CATALOG}`,
        ),
      },
      index: 0,
      total: 1,
      mode: 'edit',
    },
    listeners: { open: () => {} },
    routes: new VueRouter(),
  });
  await openedEditor(container);

  await fireEvent.click(screen.getByRole('button', { name: hintsLabel$() }));
  const editHint = screen.getByRole('button', { name: editHintLabel$({ number: 1 }) });
  const hint = editHint.closest('[data-testid="hint"]');
  await fireEvent.click(editHint);
  const hintEditor = await openedEditor(hint);
  hintEditor.chain().focus('end').insertContent(' New hint').run();
  await fireEvent.click(screen.getByRole('button', { name: closeBtnLabel$() }));

  const [saved] = emitted()['update:rawData'].at(-1);
  expect(saved).toContain('New hint');
  expect(saved).toContain('placeholder-text="Enter your answer here"');
});
