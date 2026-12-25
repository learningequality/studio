/**
 * Base class for every interaction descriptor.
 *
 * A descriptor owns everything about one QTI interaction except how it looks: recognising
 * its element, resolving which question type an element represents, parsing XML to state,
 * building XML back, and validating that state. The Vue editor is deliberately not part of
 * it, so that headless parse/validation does not import any .vue components.
 *
 * The contract is checked as the descriptor is constructed, which happens at import time
 * for the module singletons.
 */

import { Placement } from '../constants';
import { contentChildrenOf } from '../serialization/xml';

/**
 * Methods a subclass has to implement. `matches` and `getTypeOptions` are not listed
 * because this class provides usable defaults for them.
 *
 * `buildXML` and `validate` take a trailing `{ language }`: the exercise language
 * answers are written in, for descriptors whose answers depend on it.
 */
const REQUIRED_METHODS = [
  'getQuestionType',
  'getResponseDeclarationSchema',
  'parse',
  'buildXML',
  'validate',
];

export class InteractionDescriptor {
  richTextFields({ prompt }, options = []) {
    return [{ html: prompt }, ...options.map(({ content }) => ({ html: content }))];
  }

  /**
   * @param {object} options
   * @param {string} options.type - The interaction's XML tag name, e.g. 'qti-choice-interaction'
   * @param {string[]} options.questionTypes - QuestionType values this interaction can author
   * @param {string} [options.placement] - Placement.BLOCK (default) or Placement.INLINE.
   *   Inline interactions are handed the whole item body to parse, since their prompt lives
   *   in the body around them rather than in a `<qti-prompt>` child.
   */
  constructor({ type, questionTypes, placement = Placement.BLOCK } = {}) {
    const name = this.constructor.name;

    if (!type) {
      throw new Error(`${name}: type is required`);
    }
    if (!Array.isArray(questionTypes) || !questionTypes.length) {
      throw new Error(`${name}: questionTypes must list at least one question type`);
    }

    if (!Object.values(Placement).includes(placement)) {
      throw new Error(`${name}: placement must be one of ${Object.values(Placement).join(', ')}`);
    }

    const missing = REQUIRED_METHODS.filter(method => typeof this[method] !== 'function');
    if (missing.length) {
      throw new Error(`${name}: missing required method(s) ${missing.join(', ')}`);
    }

    this.type = type;
    this.questionTypes = questionTypes;
    this.placement = placement;
  }

  /**
   * Whether this descriptor handles the given interaction element. Defaults to matching the
   * element whose tag name is this interaction's type; interactions that can appear nested
   * in the item body (inline ones) override this.
   *
   * @param {Element} el
   * @returns {boolean}
   */
  matches(el) {
    return el.tagName.toLowerCase() === this.type;
  }

  /**
   * Whether the item body has the shape this interaction's builder writes, so that editing
   * and rebuilding it loses nothing. The default is the block shape: the interaction alone.
   *
   * @param {Element} bodyEl
   * @returns {boolean}
   */
  isSupportedBody(bodyEl) {
    const content = contentChildrenOf(bodyEl);
    return content.length === 1 && this.matches(content[0]);
  }

  /**
   * Options this interaction contributes to the question type selector. An interaction that
   * authors are not meant to pick directly contributes none.
   *
   * @returns {Array<{ value: string, label: string, description: string }>}
   */
  getTypeOptions() {
    return [];
  }

  /**
   * The facets a question type takes when a question is converted to it (see
   * conversion/). Subclasses are passed the question type. The default takes
   * none, so only the question carries over.
   *
   * @returns {import('../conversion').ConversionFormat}
   */
  getConversionFormat() {
    return {};
  }

  /**
   * The state as facets, for converting the question to another type. Subclasses are also
   * passed the question type and `{ language }`, the exercise language, for content the
   * author sees written in it. Everything the state holds beyond the question must be
   * exported: what isn't would be lost without a warning.
   *
   * @param {object} state
   * @returns {import('../conversion').ConvertibleContent}
   */
  exportContent(state) {
    return { prompt: state.prompt ?? '' };
  }

  /**
   * A state holding the facets this type takes (getConversionFormat), already carried into
   * its format. Subclasses are also passed the question type and `{ language }`, the
   * exercise language, which content the author saw written in it arrives in. The default
   * is a new question with the question carried over.
   *
   * @param {import('../conversion').ConvertibleContent} content
   * @returns {object}
   */
  importContent(content) {
    return { ...this.parse('', []), prompt: content.prompt };
  }
}
