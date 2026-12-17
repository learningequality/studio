/**
 * Hints, which QTI has no element of its own for.
 *
 * A legacy question's hints are carried in the item's `<qti-catalog-info>` — dormant
 * content the delivery engine never renders on its own — as cards tagged with a Kolibri
 * support value.
 *
 *   <qti-catalog-info>
 *     <qti-catalog id="kolibri-hints">
 *       <qti-card support="ext:kolibri-hint">
 *         <qti-html-content><p>Try halving it first</p></qti-html-content>
 *       </qti-card>
 *     </qti-catalog>
 *   </qti-catalog-info>
 */

import { generateRandomSlug } from '../utils/generateRandomSlug';
import {
  attributesOf,
  contentChildrenOf,
  getContentHTML,
  hasNonNamespaceAttributes,
  isChildElement,
} from './xml';
import { hasRichTextContent } from 'shared/views/TipTapEditor/TipTapEditor/utils/comparisonKey';

/** The catalog this editor writes hints into. */
export const HINT_CATALOG_ID = 'kolibri-hints';

/** The support value that marks a card as a hint. Mirrors qti/catalog.py. */
export const HINT_SUPPORT = 'ext:kolibri-hint';

const isHint = card =>
  card.localName === 'qti-card' && card.getAttribute('support') === HINT_SUPPORT;

const directHtmlContent = card =>
  [...card.children].find(child => child.localName === 'qti-html-content');

export function hasForeignHintContent(card, itemNamespace) {
  if (!isHint(card)) return false;
  const content = directHtmlContent(card);
  return (
    Boolean(content?.hasChildNodes()) &&
    (card.namespaceURI !== itemNamespace || content.namespaceURI !== itemNamespace)
  );
}

export function parseHints(doc, { preview = false } = {}) {
  const childrenNamed = (parent, name) =>
    [...parent.children].filter(child => isChildElement(child, name));
  const cards = [...doc.querySelectorAll(`[support="${HINT_SUPPORT}"]`)].filter(
    card =>
      isHint(card) &&
      (preview ||
        (card.namespaceURI === doc.documentElement.namespaceURI &&
          isChildElement(card, 'qti-card') &&
          card.parentElement.localName === 'qti-catalog' &&
          !card.closest('math'))),
  );

  return cards.map(card => {
    const htmlContent =
      (preview ? directHtmlContent(card) : childrenNamed(card, 'qti-html-content')[0]) ??
      childrenNamed(card, 'qti-card-entry').flatMap(entry =>
        childrenNamed(entry, 'qti-html-content'),
      )[0];
    return {
      id: generateRandomSlug('hint'),
      content: htmlContent ? getContentHTML(htmlContent).trim() : '',
    };
  });
}

/**
 * Whether this is a hint card in the shape the editor writes, which parseHints reads in full.
 *
 * @param {Node} card
 * @returns {boolean}
 */
function isHintCard(card) {
  if (!isChildElement(card, 'qti-card')) {
    return false;
  }
  const attrs = attributesOf(card);
  const [content, ...rest] = contentChildrenOf(card);
  return (
    attrs.length === 1 &&
    attrs[0].name === 'support' &&
    attrs[0].value === HINT_SUPPORT &&
    !rest.length &&
    (!content ||
      (isChildElement(content, 'qti-html-content') && !hasNonNamespaceAttributes(content)))
  );
}

/**
 * Whether the item's `<qti-catalog-info>` holds only the hint catalog, with only cards
 * parseHints reads in full, so an edit that rewrites it drops nothing. Change it with
 * parseHints.
 *
 * @param {Element} catalogInfo
 * @returns {boolean}
 */
export function holdsOnlyHints(catalogInfo) {
  return (
    !hasNonNamespaceAttributes(catalogInfo) &&
    contentChildrenOf(catalogInfo).every(
      catalog =>
        isChildElement(catalog, 'qti-catalog') &&
        attributesOf(catalog).length === 1 &&
        catalog.getAttribute('id') === HINT_CATALOG_ID &&
        contentChildrenOf(catalog).every(isHintCard),
    )
  );
}

/**
 * Whether a hint holds anything worth writing.
 *
 * An empty card is schema-valid but says nothing, so a hint the author has not written
 * yet stays in the editor without reaching the item — the same log-and-skip rule the
 * legacy conversion applies to a hint with no text.
 *
 * @param {{ content: string }} hint
 * @returns {boolean}
 */
export function hintHasContent(hint) {
  return hasRichTextContent(hint.content, { includeHorizontalRules: true });
}
