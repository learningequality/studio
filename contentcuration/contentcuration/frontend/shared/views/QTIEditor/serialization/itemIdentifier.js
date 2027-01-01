import { parseXML } from './xml';
import { hexToBase64 } from 'shared/utils/hexToBase64';

const serializer = new XMLSerializer();

/**
 * Mirrors `hex_to_qti_id` in utils/assessment/qti/convert.py.
 *
 * @param {string} hex - 32 digit hex id
 */
export function hexToQtiId(hex) {
  return `K${hexToBase64(hex).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}

/**
 * @param {string} rawData - Full QTI assessment item XML
 * @param {string} assessmentId - 32 digit hex id
 * @returns {string} The item XML, its root `identifier` encoding assessmentId
 */
export function setItemIdentifier(rawData, assessmentId) {
  const root = parseXML(rawData).documentElement;
  root.setAttribute('identifier', hexToQtiId(assessmentId));
  return `<?xml version="1.0" encoding="UTF-8"?>\n${serializer.serializeToString(root)}`;
}
