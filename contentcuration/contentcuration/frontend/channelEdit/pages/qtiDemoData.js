import { AssessmentItemTypes } from 'shared/views/QTIEditor/constants';

/**
 * Demo item 1: a real choice interaction XML so the full load path can
 * be verified end-to-end (parseItem → useQtiItem → InteractionSection →
 * ChoiceInteractionEditor).
 */
export const CHOICE_ITEM_XML = `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-item
  xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0"
  identifier="item-1"
  title="Which planet is closest to the Sun?"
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
      <qti-value>mercury</qti-value>
    </qti-correct-response>
  </qti-response-declaration>

  <qti-item-body>
    <qti-choice-interaction
      response-identifier="RESPONSE"
      max-choices="1"
    >
      <qti-prompt>Which planet is closest to the Sun?</qti-prompt>
      <qti-simple-choice identifier="mercury">Mercury</qti-simple-choice>
      <qti-simple-choice identifier="venus">Venus</qti-simple-choice>
      <qti-simple-choice identifier="earth">Earth</qti-simple-choice>
      <qti-simple-choice identifier="mars">Mars</qti-simple-choice>
    </qti-choice-interaction>
  </qti-item-body>
</qti-assessment-item>`;

/**
 * Demo item 2: a multi-select choice interaction XML (max-choices > 1).
 */
export const MULTI_CHOICE_ITEM_XML = `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-item
  xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0"
  identifier="item-2"
  title="Select all the prime numbers."
  adaptive="false"
  time-dependent="false"
  xml:lang="en"
  tool-name="kolibri"
>
  <qti-response-declaration
    identifier="RESPONSE"
    cardinality="multiple"
    base-type="identifier"
  >
    <qti-correct-response>
      <qti-value>two</qti-value>
      <qti-value>three</qti-value>
      <qti-value>five</qti-value>
    </qti-correct-response>
  </qti-response-declaration>

  <qti-item-body>
    <qti-choice-interaction
      response-identifier="RESPONSE"
      max-choices="4"
    >
      <qti-prompt>Select all the prime numbers.</qti-prompt>
      <qti-simple-choice identifier="one">1</qti-simple-choice>
      <qti-simple-choice identifier="two">2</qti-simple-choice>
      <qti-simple-choice identifier="three">3</qti-simple-choice>
      <qti-simple-choice identifier="four">4</qti-simple-choice>
      <qti-simple-choice identifier="five">5</qti-simple-choice>
    </qti-choice-interaction>
  </qti-item-body>
</qti-assessment-item>`;

/**
 * Demo item 3: numeric text-entry — student types an acceptable number.
 */
export const NUMERIC_ITEM_XML = `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-item
  xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0"
  identifier="item-numeric"
  title="Speed of light"
  adaptive="false"
  time-dependent="false"
  xml:lang="en"
  tool-name="kolibri"
>
  <qti-response-declaration
    identifier="RESPONSE"
    cardinality="multiple"
    base-type="float"
  >
    <qti-correct-response>
      <qti-value>299792458</qti-value>
      <qti-value>3e8</qti-value>
    </qti-correct-response>
  </qti-response-declaration>

  <qti-item-body>
    <div>
      <div><p>What is the speed of light in m/s? (enter one of the accepted values)</p></div>
      <p><qti-text-entry-interaction response-identifier="RESPONSE"/></p>
    </div>
  </qti-item-body>
</qti-assessment-item>`;

/**
 * Demo item 4: textEntry — student types a string answer (case-sensitive option shown).
 */
export const TEXT_ENTRY_ITEM_XML = `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-item
  xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0"
  identifier="item-text-entry"
  title="Chemical symbol for water"
  adaptive="false"
  time-dependent="false"
  xml:lang="en"
  tool-name="kolibri"
>
  <qti-response-declaration
    identifier="RESPONSE"
    cardinality="single"
    base-type="string"
  >
    <qti-correct-response>
      <qti-value>H2O</qti-value>
      <qti-value>h2o</qti-value>
      <qti-value>H2o</qti-value>
    </qti-correct-response>

    <!-- Per-answer case sensitivity lives here; entries are case-insensitive by
         default, so only the case-sensitive answer carries the attribute. -->
    <qti-mapping default-value="0">
      <qti-map-entry map-key="H2O" mapped-value="1" case-sensitive="true"/>
      <qti-map-entry map-key="h2o" mapped-value="1"/>
      <qti-map-entry map-key="H2o" mapped-value="1"/>
    </qti-mapping>
  </qti-response-declaration>

  <qti-item-body>
    <div>
      <div><p>What is the chemical symbol for water?</p></div>
      <p><qti-text-entry-interaction response-identifier="RESPONSE" expected-length="10"/></p>
    </div>
  </qti-item-body>
</qti-assessment-item>`;

/**
 * Demo item 5: freeResponse — open-ended, no correct answer.
 */
export const FREE_RESPONSE_ITEM_XML = `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-item
  xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0"
  identifier="item-free-response"
  title="Describe photosynthesis"
  adaptive="false"
  time-dependent="false"
  xml:lang="en"
  tool-name="kolibri"
>
  <qti-response-declaration
    identifier="RESPONSE"
    cardinality="single"
    base-type="string"
  />

  <qti-item-body>
    <div>
      <div><p>Describe the process of photosynthesis in your own words.</p></div>
      <p><qti-text-entry-interaction response-identifier="RESPONSE" expected-length="50"/></p>
    </div>
  </qti-item-body>
</qti-assessment-item>`;

/**
 * Demo item 6: ordering interaction — learner arranges planets in correct order.
 * Uses cardinality="ordered" and base-type="identifier" per QTI 3.0 §3.2.10.
 */
export const ORDERING_ITEM_XML = `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-item
  xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0"
  identifier="item-ordering"
  title="Order the planets by distance from the Sun"
  adaptive="false"
  time-dependent="false"
  xml:lang="en"
  tool-name="kolibri"
>
  <qti-response-declaration
    identifier="RESPONSE"
    cardinality="ordered"
    base-type="identifier"
  >
    <qti-correct-response>
      <qti-value>order_mercury</qti-value>
      <qti-value>order_venus</qti-value>
      <qti-value>order_earth</qti-value>
      <qti-value>order_mars</qti-value>
    </qti-correct-response>
  </qti-response-declaration>

  <qti-item-body>
    <qti-order-interaction
      response-identifier="RESPONSE"
      orientation="vertical"
      shuffle="true"
    >
      <qti-prompt><p>Arrange the planets in order from closest to farthest from the Sun.</p></qti-prompt>
      <qti-simple-choice identifier="order_mercury">Mercury</qti-simple-choice>
      <qti-simple-choice identifier="order_venus">Venus</qti-simple-choice>
      <qti-simple-choice identifier="order_earth">Earth</qti-simple-choice>
      <qti-simple-choice identifier="order_mars">Mars</qti-simple-choice>
    </qti-order-interaction>
  </qti-item-body>
</qti-assessment-item>`;

/**
 * Demo item 7: associate interaction — learner connects countries to capitals.
 * Uses cardinality="multiple" and base-type="pair" per QTI 3.0 §3.2.13.
 */
export const ASSOCIATE_ITEM_XML = `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-item
  xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0"
  identifier="item-associate"
  title="Match each country with its capital city"
  adaptive="false"
  time-dependent="false"
  xml:lang="en"
  tool-name="kolibri"
>
  <qti-response-declaration
    identifier="RESPONSE"
    cardinality="multiple"
    base-type="pair"
  >
    <qti-correct-response>
      <qti-value>choice_kenya choice_nairobi</qti-value>
      <qti-value>choice_japan choice_tokyo</qti-value>
      <qti-value>choice_brazil choice_brasilia</qti-value>
    </qti-correct-response>
  </qti-response-declaration>

  <qti-item-body>
    <qti-associate-interaction
      response-identifier="RESPONSE"
      shuffle="true"
      max-associations="3"
    >
      <qti-prompt><p>Match each country with its capital city:</p></qti-prompt>
      <qti-simple-associable-choice identifier="choice_kenya" match-max="1">Kenya</qti-simple-associable-choice>
      <qti-simple-associable-choice identifier="choice_nairobi" match-max="1">Nairobi</qti-simple-associable-choice>
      <qti-simple-associable-choice identifier="choice_japan" match-max="1">Japan</qti-simple-associable-choice>
      <qti-simple-associable-choice identifier="choice_tokyo" match-max="1">Tokyo</qti-simple-associable-choice>
      <qti-simple-associable-choice identifier="choice_brazil" match-max="1">Brazil</qti-simple-associable-choice>
      <qti-simple-associable-choice identifier="choice_brasilia" match-max="1">Brasília</qti-simple-associable-choice>
      <qti-simple-associable-choice identifier="choice_mombasa" match-max="1">Mombasa</qti-simple-associable-choice>
      <qti-simple-associable-choice identifier="choice_osaka" match-max="1">Osaka</qti-simple-associable-choice>
    </qti-associate-interaction>
  </qti-item-body>
</qti-assessment-item>`;

/**
 * Demo item 8: match interaction — learner matches animals to their traits.
 * Uses cardinality="multiple" and base-type="directedPair".
 * Bat has two answers, "Can fly" and "Mammal" are each shared by two rows, and
 * "Reptile" is a distractor.
 */
export const MATCH_ITEM_XML = `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-item
  xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0"
  identifier="item-match"
  title="Match each animal with its traits"
  adaptive="false"
  time-dependent="false"
  xml:lang="en"
  tool-name="kolibri"
>
  <qti-response-declaration
    identifier="RESPONSE"
    cardinality="multiple"
    base-type="directedPair"
  >
    <qti-correct-response>
      <qti-value>row_bat choice_mammal</qti-value>
      <qti-value>row_bat choice_fly</qti-value>
      <qti-value>row_eagle choice_bird</qti-value>
      <qti-value>row_eagle choice_fly</qti-value>
      <qti-value>row_whale choice_mammal</qti-value>
    </qti-correct-response>
  </qti-response-declaration>

  <qti-item-body>
    <qti-match-interaction
      response-identifier="RESPONSE"
      shuffle="true"
      max-associations="5"
    >
      <qti-prompt><p>Match each animal with its traits:</p></qti-prompt>
      <qti-simple-match-set>
        <qti-simple-associable-choice identifier="row_bat" match-max="2">Bat</qti-simple-associable-choice>
        <qti-simple-associable-choice identifier="row_eagle" match-max="2">Eagle</qti-simple-associable-choice>
        <qti-simple-associable-choice identifier="row_whale" match-max="1">Whale</qti-simple-associable-choice>
      </qti-simple-match-set>
      <qti-simple-match-set>
        <qti-simple-associable-choice identifier="choice_mammal" match-max="2">Mammal</qti-simple-associable-choice>
        <qti-simple-associable-choice identifier="choice_fly" match-max="2">Can fly</qti-simple-associable-choice>
        <qti-simple-associable-choice identifier="choice_bird" match-max="1">Bird</qti-simple-associable-choice>
        <qti-simple-associable-choice identifier="choice_reptile" match-max="1">Reptile</qti-simple-associable-choice>
      </qti-simple-match-set>
    </qti-match-interaction>
  </qti-item-body>
</qti-assessment-item>`;

/**
 * Hardcoded items covering different states:
 *  - item-1: single-select choice interaction
 *  - item-2: multi-select choice interaction
 *  - item-numeric: numeric text-entry
 *  - item-text-entry: string text-entry with case-sensitive answers
 *  - item-free-response: free-response text-entry (no correct answer)
 *  - item-ordering: ordering interaction (planets by distance from the Sun)
 *  - item-associate: associate interaction (countries to capitals, with distractors)
 *  - item-match: match interaction (animals to traits, with shared answers and a distractor)
 */
export const INITIAL_ASSESSMENTS = [
  {
    assessment_id: 'demo-item-1',
    type: AssessmentItemTypes.QTI,
    raw_data: CHOICE_ITEM_XML,
  },
  {
    assessment_id: 'demo-item-2',
    type: AssessmentItemTypes.QTI,
    raw_data: MULTI_CHOICE_ITEM_XML,
  },
  {
    assessment_id: 'demo-item-numeric',
    type: AssessmentItemTypes.QTI,
    raw_data: NUMERIC_ITEM_XML,
  },
  {
    assessment_id: 'demo-item-text-entry',
    type: AssessmentItemTypes.QTI,
    raw_data: TEXT_ENTRY_ITEM_XML,
  },
  {
    assessment_id: 'demo-item-free-response',
    type: AssessmentItemTypes.QTI,
    raw_data: FREE_RESPONSE_ITEM_XML,
  },
  {
    assessment_id: 'demo-item-ordering',
    type: AssessmentItemTypes.QTI,
    raw_data: ORDERING_ITEM_XML,
  },
  {
    assessment_id: 'demo-item-associate',
    type: AssessmentItemTypes.QTI,
    raw_data: ASSOCIATE_ITEM_XML,
  },
  {
    assessment_id: 'demo-item-match',
    type: AssessmentItemTypes.QTI,
    raw_data: MATCH_ITEM_XML,
  },
];
