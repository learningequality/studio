import { QtiInteraction, QuestionType, BaseType, Cardinality } from '../../constants';
import { InteractionDescriptor } from '../InteractionDescriptor';
import { parseMatchInteraction, buildMatchInteractionXML, hasTwoMatchSets } from './parse';
import { exportMatchContent, getMatchConversionFormat, importMatchContent } from './convert';
import { validateMatchInteraction } from './validation';

/**
 * Owns all match-specific interaction logic: schema, parse, buildXML, and validate.
 */
export class MatchInteractionDescriptor extends InteractionDescriptor {
  constructor() {
    super({
      type: QtiInteraction.MATCH,
      questionTypes: [QuestionType.MATCH],
    });
  }

  getTypeOptions(tr) {
    return [
      {
        value: QuestionType.MATCH,
        label: tr.matchLabel$(),
        description: tr.matchDescription$(),
      },
    ];
  }

  /**
   * Match always has exactly one question type. Throws on a shape the editor cannot
   * represent, which resolveDescriptor reports as a parse error.
   *
   * @param {Element} el
   * @returns {string}
   */
  getQuestionType(el) {
    if (!hasTwoMatchSets(el)) {
      throw new Error('qti-match-interaction must have exactly two qti-simple-match-set');
    }
    return QuestionType.MATCH;
  }

  /**
   * @returns {{ baseType: string, cardinality: string }}
   */
  getResponseDeclarationSchema() {
    return {
      baseType: BaseType.DIRECTED_PAIR,
      cardinality: Cardinality.MULTIPLE,
    };
  }

  richTextFields(state) {
    const choices = [
      ...state.rows,
      ...state.rows.flatMap(row => row.matches),
      ...state.distractors,
    ];
    return [...super.richTextFields(state), ...choices.map(({ content }) => ({ html: content }))];
  }

  /**
   * Parse <qti-match-interaction> body XML + response declarations → MatchState.
   *
   * @param {string} bodyXml
   * @param {string[]} responseDeclarations
   * @returns {object} MatchState
   */
  parse(bodyXml, responseDeclarations) {
    return parseMatchInteraction(bodyXml, responseDeclarations);
  }

  /**
   * Serialize MatchState → { bodyXml, responseDeclarations }.
   *
   * @param {object} state - MatchState
   * @param {string} questionType
   * @returns {{ bodyXml: string, responseDeclarations: string[] }}
   */
  buildXML(state, questionType) {
    return buildMatchInteractionXML(state, questionType, this.getResponseDeclarationSchema());
  }

  /**
   * Validate MatchState → ValidationError[].
   *
   * @param {object} state - MatchState
   * @returns {Array<{ code: string, id?: string, index?: number, text?: string }>}
   */
  validate(state) {
    return validateMatchInteraction(state);
  }

  /**
   * @returns {import('../../conversion').ConversionFormat}
   */
  getConversionFormat() {
    return getMatchConversionFormat();
  }

  /**
   * @param {object} state - MatchState
   * @returns {import('../../conversion').ConvertibleContent}
   */
  exportContent(state) {
    return exportMatchContent(state);
  }

  /**
   * @param {import('../../conversion').ConvertibleContent} content
   * @returns {object} MatchState
   */
  importContent(content) {
    return importMatchContent(content);
  }
}

/** Singleton — safe to import from any file in the match module tree. */
export const matchInteractionDescriptor = new MatchInteractionDescriptor();
