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
