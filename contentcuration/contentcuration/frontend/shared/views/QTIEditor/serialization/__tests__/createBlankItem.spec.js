import { createBlankItemXml, DEFAULT_ITEM_TITLE } from '../createBlankItem';
import { hexToQtiId } from '../itemIdentifier';
import { parseItem } from '../parseItem';
import { parseXML } from '../xml';
import { QtiInteraction } from '../../constants';
import { validateQtiItem } from '../../validateItem';

const ASSESSMENT_ID = '1234567890abcdef1234567890abcdef';

describe('createBlankItemXml', () => {
  it('produces an item holding exactly one default interaction', () => {
    const { interactions } = parseItem(createBlankItemXml(ASSESSMENT_ID));

    expect(interactions).toHaveLength(1);
    expect(parseXML(interactions[0].bodyXml).documentElement.tagName.toLowerCase()).toBe(
      QtiInteraction.CHOICE,
    );
  });

  it('stamps the identifier of its assessment_id and the default title', () => {
    const item = parseItem(createBlankItemXml(ASSESSMENT_ID));

    expect(item.title).toBe(DEFAULT_ITEM_TITLE);
    // The identifier is an XML NCName: a letter or underscore, then name characters.
    expect(item.identifier).toMatch(/^[A-Za-z_][\w.-]*$/);
    expect(item.identifier).toBe(hexToQtiId(ASSESSMENT_ID));
  });

  it('is renderable but not yet complete, so the author has something to fill in', () => {
    // A blank item must parse into an interaction — otherwise the editor has nothing to
    // render — while still reporting as invalid until the author fills it in.
    expect(validateQtiItem(createBlankItemXml(ASSESSMENT_ID)).length).toBeGreaterThan(0);
  });
});
