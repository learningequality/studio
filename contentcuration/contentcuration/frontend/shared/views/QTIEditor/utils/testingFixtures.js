// Centralized QTI Mock XML Fixtures for Unit Tests

import { QTI_INTERACTION_TAGS } from '../constants';
import { registry } from '../interactions/descriptors';
import { QTI_SCHEMA_LOCATION, XSI_NS } from '../serialization/xml';

export const CHOICE_SINGLE_SELECT_XML = `<qti-choice-interaction response-identifier="RESPONSE" max-choices="1">
  <qti-prompt>Which planet is closest to the Sun?</qti-prompt>
  <qti-simple-choice identifier="mercury">Mercury</qti-simple-choice>
  <qti-simple-choice identifier="venus">Venus</qti-simple-choice>
  <qti-simple-choice identifier="earth">Earth</qti-simple-choice>
</qti-choice-interaction>`;

export const CHOICE_MULTI_SELECT_XML = `<qti-choice-interaction response-identifier="RESPONSE" max-choices="2">
  <qti-prompt>Select all that apply.</qti-prompt>
  <qti-simple-choice identifier="a">Option A</qti-simple-choice>
  <qti-simple-choice identifier="b">Option B</qti-simple-choice>
  <qti-simple-choice identifier="c">Option C</qti-simple-choice>
</qti-choice-interaction>`;

export const CHOICE_NO_PROMPT_XML = `<qti-choice-interaction response-identifier="RESPONSE" max-choices="1">
  <qti-simple-choice identifier="a">A</qti-simple-choice>
</qti-choice-interaction>`;

export const UNKNOWN_INTERACTION_XML = `<qti-unknown-interaction response-identifier="RESPONSE">
  <qti-prompt>Unknown.</qti-prompt>
</qti-unknown-interaction>`;

/**
 * Text-entry fixtures use inline placement, so bodyXml is the full
 * <qti-item-body> rather than just the interaction element.
 * This is the shape that parseItem() produces for qti-text-entry-interaction.
 */
export const TEXT_ENTRY_BODY_XML = `<qti-item-body><div><div><p>What is H2O?</p></div><p><qti-text-entry-interaction response-identifier="RESPONSE"/></p></div></qti-item-body>`;

export const TEXT_ENTRY_NUMERIC_DECL_XML = `<qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="float"><qti-correct-response><qti-value>42</qti-value></qti-correct-response></qti-response-declaration>`;

export const TEXT_ENTRY_STRING_DECL_XML = `<qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="string"><qti-correct-response><qti-value>H2O</qti-value></qti-correct-response></qti-response-declaration>`;

export const TEXT_ENTRY_FREE_DECL_XML = `<qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="string"/>`;

export const CHOICE_SINGLE_DECL_XML = `<qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="identifier">
  <qti-correct-response><qti-value>mercury</qti-value></qti-correct-response>
</qti-response-declaration>`;

export const CHOICE_MULTI_DECL_XML = `<qti-response-declaration identifier="RESPONSE" cardinality="multiple" base-type="identifier">
  <qti-correct-response>
    <qti-value>a</qti-value>
    <qti-value>c</qti-value>
  </qti-correct-response>
</qti-response-declaration>`;

export const ORDERING_XML = `<qti-order-interaction response-identifier="RESPONSE" orientation="vertical" shuffle="true">
  <qti-prompt><p>Arrange the planets in order from closest to farthest from the Sun.</p></qti-prompt>
  <qti-simple-choice identifier="order_aaa11111">Mercury</qti-simple-choice>
  <qti-simple-choice identifier="order_bbb22222">Venus</qti-simple-choice>
  <qti-simple-choice identifier="order_ccc33333">Earth</qti-simple-choice>
</qti-order-interaction>`;

export const ORDERING_DECL_XML = `<qti-response-declaration identifier="RESPONSE" cardinality="ordered" base-type="identifier">
  <qti-correct-response>
    <qti-value>order_aaa11111</qti-value>
    <qti-value>order_bbb22222</qti-value>
    <qti-value>order_ccc33333</qti-value>
  </qti-correct-response>
</qti-response-declaration>`;

// choice_eee55555 (Lysander) is unpaired — it is the fixture's distractor.
export const ASSOCIATE_XML = `<qti-associate-interaction response-identifier="RESPONSE" shuffle="true" max-associations="2">
  <qti-prompt><p>Match each character to his adversary.</p></qti-prompt>
  <qti-simple-associable-choice identifier="choice_aaa11111" match-max="1">Antonio</qti-simple-associable-choice>
  <qti-simple-associable-choice identifier="choice_bbb22222" match-max="1">Prospero</qti-simple-associable-choice>
  <qti-simple-associable-choice identifier="choice_ccc33333" match-max="1">Capulet</qti-simple-associable-choice>
  <qti-simple-associable-choice identifier="choice_ddd44444" match-max="1">Montague</qti-simple-associable-choice>
  <qti-simple-associable-choice identifier="choice_eee55555" match-max="1">Lysander</qti-simple-associable-choice>
</qti-associate-interaction>`;

export const ASSOCIATE_DECL_XML = `<qti-response-declaration identifier="RESPONSE" cardinality="multiple" base-type="pair">
  <qti-correct-response>
    <qti-value>choice_aaa11111 choice_bbb22222</qti-value>
    <qti-value>choice_ccc33333 choice_ddd44444</qti-value>
  </qti-correct-response>
</qti-response-declaration>`;

// choice_reptile is named by no correct-response value — the fixture's distractor.
export const MATCH_XML = `<qti-match-interaction response-identifier="RESPONSE" shuffle="true" max-associations="3">
  <qti-prompt><p>Match each animal to its biological classification class.</p></qti-prompt>
  <qti-simple-match-set>
    <qti-simple-associable-choice identifier="row_dog" match-max="1">Dog</qti-simple-associable-choice>
    <qti-simple-associable-choice identifier="row_eagle" match-max="1">Eagle</qti-simple-associable-choice>
    <qti-simple-associable-choice identifier="row_frog" match-max="1">Frog</qti-simple-associable-choice>
  </qti-simple-match-set>
  <qti-simple-match-set>
    <qti-simple-associable-choice identifier="choice_bird" match-max="1">Bird</qti-simple-associable-choice>
    <qti-simple-associable-choice identifier="choice_mammal" match-max="1">Mammal</qti-simple-associable-choice>
    <qti-simple-associable-choice identifier="choice_amphibian" match-max="1">Amphibian</qti-simple-associable-choice>
    <qti-simple-associable-choice identifier="choice_reptile" match-max="1">Reptile</qti-simple-associable-choice>
  </qti-simple-match-set>
</qti-match-interaction>`;

export const MATCH_DECL_XML = `<qti-response-declaration identifier="RESPONSE" cardinality="multiple" base-type="directedPair">
  <qti-correct-response>
    <qti-value>row_dog choice_mammal</qti-value>
    <qti-value>row_eagle choice_bird</qti-value>
    <qti-value>row_frog choice_amphibian</qti-value>
  </qti-correct-response>
</qti-response-declaration>`;

// A third match set is outside what the editor can represent.
export const MATCH_THREE_SETS_XML = MATCH_XML.replace(
  '</qti-match-interaction>',
  '<qti-simple-match-set/></qti-match-interaction>',
);

// Full QTI Assessment Item XML Documents

export const VALID_CHOICE_ITEM_DOCUMENT = `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-item
  xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0"
  identifier="item-test-1"
  title="Test Question"
  adaptive="false"
  time-dependent="false"
  xml:lang="en"
  tool-name="kolibri"
>
  <qti-response-declaration
    identifier="RESPONSE"
    cardinality="single"
    base-type="identifier"
  >
    <qti-correct-response>
      <qti-value>choice-a</qti-value>
    </qti-correct-response>
  </qti-response-declaration>

  <qti-item-body>
    <qti-choice-interaction response-identifier="RESPONSE" max-choices="1">
      <qti-prompt>Pick one.</qti-prompt>
      <qti-simple-choice identifier="choice-a">A</qti-simple-choice>
      <qti-simple-choice identifier="choice-b">B</qti-simple-choice>
    </qti-choice-interaction>
  </qti-item-body>
</qti-assessment-item>`;

export const CHOICE_ITEM_DOCUMENT_NO_PROMPT = `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-item
  xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0"
  identifier="item-test-2"
  title="Test Question"
  adaptive="false"
  time-dependent="false"
  xml:lang="en"
  tool-name="kolibri"
>
  <qti-response-declaration
    identifier="RESPONSE"
    cardinality="single"
    base-type="identifier"
  >
    <qti-correct-response>
      <qti-value>choice-a</qti-value>
    </qti-correct-response>
  </qti-response-declaration>

  <qti-item-body>
    <qti-choice-interaction response-identifier="RESPONSE" max-choices="1">
      <qti-simple-choice identifier="choice-a">A</qti-simple-choice>
      <qti-simple-choice identifier="choice-b">B</qti-simple-choice>
    </qti-choice-interaction>
  </qti-item-body>
</qti-assessment-item>`;

export const CHOICE_ITEM_DOCUMENT_NO_CORRECT_ANSWER = `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-item
  xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0"
  identifier="item-test-3"
  title="Test Question"
  adaptive="false"
  time-dependent="false"
  xml:lang="en"
  tool-name="kolibri"
>
  <qti-response-declaration
    identifier="RESPONSE"
    cardinality="single"
    base-type="identifier"
  />

  <qti-item-body>
    <qti-choice-interaction response-identifier="RESPONSE" max-choices="1">
      <qti-prompt>Pick one.</qti-prompt>
      <qti-simple-choice identifier="choice-a">A</qti-simple-choice>
      <qti-simple-choice identifier="choice-b">B</qti-simple-choice>
    </qti-choice-interaction>
  </qti-item-body>
</qti-assessment-item>`;

/**
 * An ordering item missing its prompt — used to check that an interaction which reports
 * nothing to the card is still reported as incomplete.
 */
export const ORDERING_ITEM_DOCUMENT_NO_PROMPT = `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-item
  xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0"
  identifier="item-ordering"
  title="Ordering"
  adaptive="false"
  time-dependent="false"
  xml:lang="en"
  tool-name="kolibri"
>
  <qti-response-declaration identifier="RESPONSE" cardinality="ordered" base-type="identifier">
    <qti-correct-response>
      <qti-value>order_aaa11111</qti-value>
      <qti-value>order_bbb22222</qti-value>
    </qti-correct-response>
  </qti-response-declaration>

  <qti-item-body>
    <qti-order-interaction response-identifier="RESPONSE" orientation="vertical" shuffle="true">
      <qti-simple-choice identifier="order_aaa11111">Mercury</qti-simple-choice>
      <qti-simple-choice identifier="order_bbb22222">Venus</qti-simple-choice>
    </qti-order-interaction>
  </qti-item-body>
</qti-assessment-item>`;

/**
 * A text-entry item whose declaration carries no correct response — an open-ended
 * question, which only surveys accept.
 */
export const FREE_RESPONSE_ITEM_DOCUMENT = `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-item
  xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0"
  identifier="item-free"
  title="Free Response"
  adaptive="false"
  time-dependent="false"
  xml:lang="en"
  tool-name="kolibri"
>
  <qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="string" />

  <qti-item-body>
    <p>Tell us what you think.</p>
    <p><qti-text-entry-interaction response-identifier="RESPONSE" /></p>
  </qti-item-body>
</qti-assessment-item>`;

const TEXT_ENTRY_PARAGRAPH = '<p><qti-text-entry-interaction response-identifier="RESPONSE" /></p>';

/** A block interaction with a stimulus beside it, which the editor would delete. */
export const CHOICE_ITEM_DOCUMENT_WITH_STIMULUS = VALID_CHOICE_ITEM_DOCUMENT.replace(
  '<qti-item-body>',
  '<qti-item-body><p>Read the passage.</p>',
);

/** An item the editor cannot reproduce, which would break its rules if they applied. */
export const CHOICE_ITEM_DOCUMENT_NO_CORRECT_ANSWER_WITH_STIMULUS =
  CHOICE_ITEM_DOCUMENT_NO_CORRECT_ANSWER.replace(
    '<qti-item-body>',
    '<qti-item-body><p>Read the passage.</p>',
  );

export const TEXT_ENTRY_ITEM_DOCUMENT_SHARED_PARAGRAPH = FREE_RESPONSE_ITEM_DOCUMENT.replace(
  TEXT_ENTRY_PARAGRAPH,
  '<p>Answer: <qti-text-entry-interaction response-identifier="RESPONSE" /> km</p>',
);

/** Content after the interaction's `<p>`, which the editor would move before it. */
export const TEXT_ENTRY_ITEM_DOCUMENT_TRAILING_CONTENT = FREE_RESPONSE_ITEM_DOCUMENT.replace(
  '</qti-item-body>',
  '<p>Show your working.</p></qti-item-body>',
);

export const NUMERIC_ITEM_DOCUMENT = `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-item
  xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0"
  identifier="item-numeric"
  title="Numeric"
  adaptive="false"
  time-dependent="false"
  xml:lang="en"
  tool-name="kolibri"
>
  <qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="float">
    <qti-correct-response><qti-value>1234.5</qti-value></qti-correct-response>
  </qti-response-declaration>

  <qti-item-body>
    <p>Combien ?</p>
    <p><qti-text-entry-interaction response-identifier="RESPONSE" /></p>
  </qti-item-body>
</qti-assessment-item>`;

export const NO_INTERACTION_ITEM_DOCUMENT = `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-item
  xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0"
  identifier="item-empty"
  title="Empty Question"
  adaptive="false"
  time-dependent="false"
  xml:lang="en"
  tool-name="kolibri"
>
  <qti-item-body>
    <p>Just some text.</p>
  </qti-item-body>
</qti-assessment-item>`;

/**
 * A converted legacy question, whose hints the backend carries in a catalog. Indented as
 * the API serves it, so the parse has to cope with the whitespace inside each card.
 */
export const CHOICE_ITEM_DOCUMENT_WITH_HINTS = `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-item
  xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0"
  identifier="item-hints"
  title="Hinted Question"
  adaptive="false"
  time-dependent="false"
  xml:lang="en"
  tool-name="kolibri"
>
  <qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="identifier">
    <qti-correct-response>
      <qti-value>choice-a</qti-value>
    </qti-correct-response>
  </qti-response-declaration>

  <qti-item-body>
    <qti-choice-interaction response-identifier="RESPONSE" max-choices="1">
      <qti-prompt>Pick one.</qti-prompt>
      <qti-simple-choice identifier="choice-a">A</qti-simple-choice>
      <qti-simple-choice identifier="choice-b">B</qti-simple-choice>
    </qti-choice-interaction>
  </qti-item-body>
  <qti-catalog-info>
    <qti-catalog id="kolibri-hints">
      <qti-card support="ext:kolibri-hint">
        <qti-html-content>
          <p>test</p>
        </qti-html-content>
      </qti-card>
      <qti-card support="ext:kolibri-hint">
        <qti-html-content>
          <p>test2 2</p>
        </qti-html-content>
      </qti-card>
      <qti-card support="ext:kolibri-hint">
        <qti-html-content>
          <p>test3 3</p>
        </qti-html-content>
      </qti-card>
    </qti-catalog>
  </qti-catalog-info>
</qti-assessment-item>`;

export const CHOICE_ITEM_DOCUMENT_WITH_HINTS_AND_STIMULUS = CHOICE_ITEM_DOCUMENT_WITH_HINTS.replace(
  '<qti-item-body>',
  '<qti-item-body><p>Read the passage.</p>',
);

/** A glossary catalog beside the hints, which the prompt points at. */
export const CHOICE_ITEM_DOCUMENT_WITH_HINTS_AND_GLOSSARY = CHOICE_ITEM_DOCUMENT_WITH_HINTS.replace(
  '<qti-prompt>Pick one.</qti-prompt>',
  '<qti-prompt>Pick <span data-catalog-idref="g1">one</span>.</qti-prompt>',
).replace(
  '  </qti-catalog-info>',
  `    <qti-catalog id="g1">
      <qti-card support="glossary-on-screen">
        <qti-html-content><p>Exactly one.</p></qti-html-content>
      </qti-card>
    </qti-catalog>
  </qti-catalog-info>`,
);

export const CHOICE_ITEM_DOCUMENT_WITH_SCHEMA_LOCATION = CHOICE_ITEM_DOCUMENT_WITH_HINTS.replace(
  'xml:lang="en"\n>',
  `xml:lang="en"
  xmlns:xsi="${XSI_NS}"
  xsi:schemaLocation="${QTI_SCHEMA_LOCATION}"
>`,
);

export const CHOICE_ITEM_DOCUMENT_WITH_STYLESHEET = CHOICE_ITEM_DOCUMENT_WITH_HINTS.replace(
  '\n\n  <qti-item-body>',
  `
  <qti-stylesheet href="style.css" type="text/css"/>
  <qti-item-body>`,
);

export const STYLESHEET_ITEM_DOCUMENT_NO_PROMPT = CHOICE_ITEM_DOCUMENT_WITH_STYLESHEET.replace(
  '<qti-prompt>Pick one.</qti-prompt>',
  '',
);

export const CHOICE_ITEM_DOCUMENT_WITH_MODAL_FEEDBACK = CHOICE_ITEM_DOCUMENT_WITH_HINTS.replace(
  '\n\n  <qti-item-body>',
  `
  <qti-outcome-declaration identifier="FEEDBACK" cardinality="single" base-type="identifier"/>
  <qti-item-body>`,
).replace(
  '\n</qti-assessment-item>',
  `
  <qti-modal-feedback outcome-identifier="FEEDBACK" identifier="correct" show-hide="show">
    <qti-content-body><p>Well done.</p></qti-content-body>
  </qti-modal-feedback>
</qti-assessment-item>`,
);

export const VALID_ASSOCIATE_ITEM_DOCUMENT = `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-item
  xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0"
  identifier="item-test-associate"
  title="Test Associate Question"
  adaptive="false"
  time-dependent="false"
  xml:lang="en"
  tool-name="kolibri"
>
  ${ASSOCIATE_DECL_XML}

  <qti-item-body>
    ${ASSOCIATE_XML}
  </qti-item-body>
</qti-assessment-item>`;

export const VALID_MATCH_ITEM_DOCUMENT = `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-item
  xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0"
  identifier="item-test-match"
  title="Test Match Question"
  adaptive="false"
  time-dependent="false"
  xml:lang="en"
  tool-name="kolibri"
>
  ${MATCH_DECL_XML}

  <qti-item-body>
    ${MATCH_XML}
  </qti-item-body>
</qti-assessment-item>`;

export const TWO_INTERACTIONS_DOCUMENT = `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-item
  xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0"
  identifier="item-multi"
  title="Multi Interaction"
  adaptive="false"
  time-dependent="false"
  xml:lang="fr"
  tool-name="kolibri"
>
  <qti-response-declaration identifier="RESP1" cardinality="single" base-type="identifier" />
  <qti-response-declaration identifier="RESP2" cardinality="single" base-type="string" />

  <qti-item-body>
    <p>Intro text</p>
    <qti-choice-interaction response-identifier="RESP1" max-choices="1">
      <qti-prompt>Question 1</qti-prompt>
    </qti-choice-interaction>
    <p>Middle text</p>
    <qti-text-entry-interaction response-identifier="RESP2" />
  </qti-item-body>
</qti-assessment-item>`;

/** Two choice interactions and a hint catalog: parses, but cannot be edited faithfully. */
export const MULTI_INTERACTION_ITEM_DOCUMENT = `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-item
  xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0"
  identifier="item-multi-choice"
  title="Two Choice Questions"
  adaptive="false"
  time-dependent="false"
  xml:lang="en"
  tool-name="kolibri"
>
  <qti-response-declaration identifier="RESP1" cardinality="single" base-type="identifier">
    <qti-correct-response><qti-value>A</qti-value></qti-correct-response>
  </qti-response-declaration>
  <qti-response-declaration identifier="RESP2" cardinality="single" base-type="identifier">
    <qti-correct-response><qti-value>C</qti-value></qti-correct-response>
  </qti-response-declaration>

  <qti-item-body>
    <qti-choice-interaction response-identifier="RESP1" max-choices="1">
      <qti-prompt>First question</qti-prompt>
      <qti-simple-choice identifier="A">Yes</qti-simple-choice>
      <qti-simple-choice identifier="B">No</qti-simple-choice>
    </qti-choice-interaction>
    <qti-choice-interaction response-identifier="RESP2" max-choices="1">
      <qti-prompt>Second question</qti-prompt>
      <qti-simple-choice identifier="C">Yes</qti-simple-choice>
      <qti-simple-choice identifier="D">No</qti-simple-choice>
    </qti-choice-interaction>
  </qti-item-body>
  <qti-catalog-info>
    <qti-catalog id="kolibri-hints">
      <qti-card support="ext:kolibri-hint">
        <qti-html-content><p>Think about it</p></qti-html-content>
      </qti-card>
    </qti-catalog>
  </qti-catalog-info>
</qti-assessment-item>`;

/**
 * An interaction QTI defines but no registered descriptor handles. Picked from the
 * registry so a fixture stays unrecognized when a descriptor is added for another type.
 */
export const UNDESCRIBED_INTERACTION = QTI_INTERACTION_TAGS.find(tag => !registry[tag]);

export const UNRECOGNIZED_INTERACTION_ITEM_DOCUMENT = `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-item
  xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0"
  identifier="item-unrecognized"
  title="Unrecognized Interaction Question"
  adaptive="false"
  time-dependent="false"
  xml:lang="en"
  tool-name="kolibri"
>
  <qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="string" />

  <qti-item-body>
    <${UNDESCRIBED_INTERACTION} response-identifier="RESPONSE">
      <qti-prompt>Describe the capital</qti-prompt>
    </${UNDESCRIBED_INTERACTION}>
  </qti-item-body>
</qti-assessment-item>`;

/**
 * Inline choice dropdowns. The second dropdown has no correct answer, which the editor's
 * rules report.
 */
export const INLINE_CHOICE_ITEM_DOCUMENT = `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-item
  xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0"
  identifier="item-inline-choice"
  title="Inline Choice"
  adaptive="false"
  time-dependent="false"
  xml:lang="en"
  tool-name="kolibri"
>
  <qti-response-declaration identifier="RESPONSE_1" cardinality="single" base-type="identifier">
    <qti-correct-response>
      <qti-value>blue</qti-value>
    </qti-correct-response>
  </qti-response-declaration>
  <qti-response-declaration identifier="RESPONSE_2" cardinality="single" base-type="identifier" />

  <qti-item-body>
    <p>The sky is <qti-inline-choice-interaction response-identifier="RESPONSE_1"><qti-inline-choice identifier="blue">blue</qti-inline-choice><qti-inline-choice identifier="red">red</qti-inline-choice></qti-inline-choice-interaction> and grass is <qti-inline-choice-interaction response-identifier="RESPONSE_2"><qti-inline-choice identifier="green">green</qti-inline-choice><qti-inline-choice identifier="purple">purple</qti-inline-choice></qti-inline-choice-interaction>.</p>
  </qti-item-body>
</qti-assessment-item>`;

/**
 * Two text entries whose declarations are listed out of body order.
 */
export const MULTI_TEXT_ENTRY_ITEM_DOCUMENT = `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-item
  xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0"
  identifier="item-multi-text-entry"
  title="Multi Text Entry"
  adaptive="false"
  time-dependent="false"
  xml:lang="en"
  tool-name="kolibri"
>
  <qti-response-declaration identifier="response_pw4rzk8d" cardinality="single" base-type="string">
    <qti-correct-response>
      <qti-value>Moon</qti-value>
    </qti-correct-response>
  </qti-response-declaration>
  <qti-response-declaration identifier="response_xq7tbn2c" cardinality="single" base-type="string">
    <qti-correct-response>
      <qti-value>Sun</qti-value>
    </qti-correct-response>
  </qti-response-declaration>

  <qti-item-body>
    <p>The Earth orbits the <qti-text-entry-interaction response-identifier="response_xq7tbn2c" />.</p>
    <p>The <qti-text-entry-interaction response-identifier="response_pw4rzk8d" /> orbits the Earth.</p>
  </qti-item-body>
</qti-assessment-item>`;

/**
 * Wraps a snippet of interaction XML into a mock 'block' object
 * simulating the output of useQtiItem()
 * @param {string} bodyXml
 * @returns {object}
 */
export const mockInteractionBlock = bodyXml => ({
  bodyXml,
  responseDeclarations: [],
});

/**
 * Wraps a snippet of interaction XML and a declaration into a mock 'block' object
 * @param {string} bodyXml
 * @param {string} declarationXml
 * @returns {object}
 */
export const mockInteractionBlockWithDecl = (bodyXml, declarationXml) => ({
  bodyXml,
  responseDeclarations: [declarationXml],
});

export const updates = emitted => emitted()['update:interaction'] || [];
