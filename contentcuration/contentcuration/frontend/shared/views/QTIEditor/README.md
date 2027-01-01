## QTI Editor

Edits an exercise's assessment items stored as [QTI 3](https://www.imsglobal.org/spec/qti/v3p0/impl) XML in `raw_data`. Rendered by `channelEdit/components/AssessmentTab/AssessmentTab.vue`.

### Flow
1. `index.vue` lists the items; each is a `components/QTIItemEditor`.
2. `composables/useQtiItem.js` parses `raw_data` with `serialization/parseItem.js` into interaction blocks (`bodyXml` + `responseDeclarations`), hints and item metadata.
3. `components/InteractionSection` resolves each block's descriptor and question type with `composables/useInteractionDescriptor.js`.
4. The interaction's `Editor.vue` (`interactions/index.js`) edits a plain state object through `composables/useInteraction.js`: `descriptor.parse` → state → `descriptor.buildXML` → `descriptor.validate`.
5. `useQtiItem` rebuilds the full item with `serialization/assembleItem.js`; `QTIItemEditor` emits `update:rawData`. `validateItem.js` `isEditableItem` shows read-only any item holding content outside the body that this rebuild doesn't write or regenerate.

Changing a question's type goes through `conversion/`: the old descriptor exports its state, the new one imports it, and whatever the change would remove or change is listed in `components/ChangeQuestionTypeModal` for the author to confirm first.

`validateItem.js` `validateQtiItem` runs the same parse and validation headless, without the Vue editors.

Which of those errors a question shows is decided by `composables/useErrorReveal.js`, which `QTIItemEditor` provides: an error about a part the author added, or about any part of a question created in this session, waits until the author leaves that part. The rest show at once, and closing the card, or a type change that leaves the question with content, shows them all. A type change that leaves it blank counts every part but the question as not yet left. The header's incomplete indicator counts every error.

> [!IMPORTANT]
> The editor is meant to be extractable, like `TipTapEditor`. Don't import Studio code from outside `QTIEditor/` and `TipTapEditor/` unless strictly necessary; take what it needs, such as the exercise language, as a prop.

### Layout
- `interactions/<type>/` — one per QTI interaction:
  - `Descriptor.js` — subclass of `InteractionDescriptor`: matches the element, picks the question type, delegates to `parse.js` and `validation.js`.
  - `parse.js` — XML ↔ state.
  - `validation.js` — state → error codes.
  - `convert.js` — state ↔ the neutral facets a question type change carries (answers, pairs, a passage).
  - `Editor.vue` — the UI; absent for headless interactions (`HEADLESS_INTERACTIONS`).
- `interactions/descriptors.js` — descriptor registry, free of `.vue` imports. `interactions/index.js` adds the editors.
- `serialization/` — item-level parse/assemble, hints (`qti-catalog-info`), XML helpers (`xml.js`), response declarations (`qti/`).
- `components/` — shared UI: hints, chip lists, toolbars, question type selector.

### Adding an interaction
1. Create `interactions/<type>/` with `Descriptor.js`, `parse.js`, `validation.js`, `convert.js` and `Editor.vue`.
2. Register the descriptor in `interactions/descriptors.js` and the editor in `interactions/index.js`.
3. Add its question types to `constants.js` and strings to `qtiEditorStrings.js`.
4. Override `getConversionFormat`, `exportContent` and `importContent` with `convert.js`, so its answers carry over when an author changes the question's type, and add a filled question of each type to `conversion/__tests__/questions.js`. Until it does, a type change from it keeps only the question without telling the author, which is why the conversion tests fail without it.
5. In `Editor.vue`, call `useErrorReveal`: render messages and error styles from `shownErrors` (or `isRevealed`, for faults worked out from the state), `touch` each field as the author leaves it (`@blur`, or both `@close` and `@leave` on an `EditableChipList`: its editor stays open when focus leaves the list), and `markAdded` each part the author adds. `subjectOf` returns a path such as `['answers', id]`, which `touch('answers', id)` and `markAdded('answers', id)` name part by part. Leaving a path also leaves each shorter one it starts with: leaving `['answers', id]` leaves `['answers']`, where an error about the whole list belongs. `utils/errorSubject.js` maps errors to paths for a prompt above answers; other layouts map their own, as match does for its rows. `interactions/__tests__/editors.spec.js` fails until the messages go through the reveal; test leaving and adding parts in the editor's own spec, with `renderNewQuestion` and `renderExistingQuestion` from `interactions/__tests__/renderInCard.js`.

### Rich text fields
Prompts, choices, items and hints are edited in `TipTapEditor` with `format="html"`.

> [!IMPORTANT]
> In `parse`, read any field TipTap loads as HTML with `getContentHTML` (or `getPromptHTML`) from `serialization/xml.js`, never `innerHTML` or `XMLSerializer`. XML serialization self-closes empty elements (`<span data-latex="…"/>`); the HTML parser doesn't treat `/>` as closing, so everything after it is nested inside and lost.
>
> On build, pass the HTML to `buildXmlNode({ innerHTML })`, which parses it as HTML and re-creates it as XML.

> [!NOTE]
> A node view that shows itself as selected, like the inline choice chip, uses `--brand-secondary-v100`, the background of KDS's global `::selection`, with `--tokens-text` for its text.
