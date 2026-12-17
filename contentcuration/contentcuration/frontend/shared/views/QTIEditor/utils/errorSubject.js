import { ValidationError } from '../constants';

/**
 * The part an error is about, for a prompt above a list of answers: `['prompt']`,
 * `['answers', id]` or `['answers']`.
 *
 * @param {{ code: string, id?: string }} error
 * @returns {string[]}
 */
export function defaultErrorSubject({ code, id }) {
  if (code === ValidationError.PROMPT_REQUIRED) return ['prompt'];
  return id ? ['answers', id] : ['answers'];
}

/**
 * The part an error is about, for a prompt above rows its errors name by index (associate's
 * pairs, match's rows) and a list of distractors: `['answers', rowKey(index)]` or
 * `['distractors']`. A blank item's error names only its id, which may repeat across rows, so it
 * goes to `['answers']`, or to `['distractors']` if the id is a distractor's. An editor whose
 * rows have parts left apart extends a row's path with the part, as match does.
 *
 * @param {Object} options
 * @param {Function} options.rowKey (index) => the key of the row at that index
 * @param {Function} options.distractors () => the distractors, each `{ id, content }`
 * @returns {Function} (error) => string[]
 */
export function listErrorSubject({ rowKey, distractors }) {
  return error => {
    if (error.code === ValidationError.DUPLICATE_DISTRACTOR_CONTENT) return ['distractors'];
    if (error.index !== undefined) return ['answers', rowKey(error.index)];
    if (error.code === ValidationError.EMPTY_CHOICE_CONTENT) {
      const isDistractor = distractors().some(({ id }) => id === error.id);
      return isDistractor ? ['distractors'] : ['answers'];
    }
    return defaultErrorSubject(error);
  };
}
