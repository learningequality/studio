import os
import tempfile
import unittest
from pathlib import Path

from lxml import etree

from contentcuration.utils.assessment.qti.validation import _compiled_schema
from contentcuration.utils.assessment.qti.validation import validate_qti_item


class CompiledSchemaTests(unittest.TestCase):
    def test_returns_xml_schema_instance(self):
        self.assertIsInstance(_compiled_schema(), etree.XMLSchema)

    def test_is_cached_across_calls(self):
        self.assertIs(_compiled_schema(), _compiled_schema())


def _item_xml(identifier, title, response_declaration, item_body):
    return (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<qti-assessment-item xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0" '
        'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" '
        'xsi:schemaLocation="http://www.imsglobal.org/xsd/imsqtiasi_v3p0 '
        'https://purl.imsglobal.org/spec/qti/v3p0/schema/xsd/imsqti_asiv3p0p1_v1p0.xsd" '
        'identifier="%s" title="%s" adaptive="false" time-dependent="false" '
        'xml:lang="en-US" tool-name="kolibri" tool-version="0.1">'
        "%s"
        '<qti-outcome-declaration identifier="SCORE" cardinality="single" base-type="float" />'
        "<qti-item-body>%s</qti-item-body>"
        '<qti-response-processing template="https://purl.imsglobal.org/spec/qti/v3p0/rptemplates/match_correct.xml" />'
        "</qti-assessment-item>"
    ) % (identifier, title, response_declaration, item_body)


VALID_CHOICE_ITEM = _item_xml(
    "item_1",
    "Sample Item",
    '<qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="identifier">'
    "<qti-correct-response><qti-value>choice_0</qti-value></qti-correct-response>"
    "</qti-response-declaration>",
    '<qti-choice-interaction response-identifier="RESPONSE" max-choices="1" min-choices="0" '
    'orientation="vertical">'
    "<qti-prompt>Select the correct answer.</qti-prompt>"
    '<qti-simple-choice identifier="choice_0" show-hide="show" fixed="false">Option A</qti-simple-choice>'
    '<qti-simple-choice identifier="choice_1" show-hide="show" fixed="false">Option B</qti-simple-choice>'
    "</qti-choice-interaction>",
)

_XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>'

_ENTITY_DOCTYPE = '<!DOCTYPE qti-assessment-item [<!ENTITY e "hi">]>'

ENTITY_CHOICE_ITEM = VALID_CHOICE_ITEM.replace(
    _XML_DECLARATION, _XML_DECLARATION + _ENTITY_DOCTYPE
).replace("Option A", "Option &e;")

ITEM_2_CHOICE_ITEM = VALID_CHOICE_ITEM.replace(
    'identifier="item_1"', 'identifier="item_2"'
)


class ValidateQTIItemTests(unittest.TestCase):
    def test_accepts_valid_item(self):
        result = validate_qti_item(VALID_CHOICE_ITEM)
        self.assertTrue(result.is_valid)
        self.assertEqual(result.errors, [])

    def test_accepts_valid_item_as_bytes(self):
        result = validate_qti_item(VALID_CHOICE_ITEM.encode("utf-8"))
        self.assertTrue(result.is_valid)

    def test_rejects_invalid_enum_value(self):
        xml = VALID_CHOICE_ITEM.replace(
            'orientation="vertical"', 'orientation="sideways"'
        )
        result = validate_qti_item(xml)
        self.assertFalse(result.is_valid)
        self.assertTrue(
            any(
                "orientation" in e.message and "sideways" in e.message
                for e in result.errors
            )
        )

    def test_rejects_missing_required_attribute(self):
        xml = VALID_CHOICE_ITEM.replace(' time-dependent="false"', "")
        result = validate_qti_item(xml)
        self.assertFalse(result.is_valid)
        self.assertTrue(any("time-dependent" in e.message for e in result.errors))

    def test_rejects_malformed_xml_without_raising(self):
        result = validate_qti_item("<qti-assessment-item><unclosed>")
        self.assertFalse(result.is_valid)
        self.assertEqual(len(result.errors), 1)

    def test_does_not_resolve_external_entities(self):
        with tempfile.NamedTemporaryFile(mode="w", suffix=".txt", delete=False) as f:
            f.write("super-secret-value")
            secret_path = f.name
        self.addCleanup(os.remove, secret_path)
        xml = (
            '<?xml version="1.0"?>'
            '<!DOCTYPE qti-assessment-item [<!ENTITY xxe SYSTEM "file://%s">]>'
            '<qti-assessment-item title="&xxe;"></qti-assessment-item>' % secret_path
        )
        result = validate_qti_item(xml)
        serialized = " ".join(e.message for e in result.errors)
        self.assertNotIn("super-secret-value", serialized)

    def test_rejects_entity_reference_without_raising(self):
        result = validate_qti_item(ENTITY_CHOICE_ITEM)
        self.assertFalse(result.is_valid)
        self.assertEqual(len(result.errors), 1)

    def test_rejects_external_entity_reference_in_body(self):
        with tempfile.NamedTemporaryFile(mode="w", suffix=".txt", delete=False) as f:
            f.write("super-secret-value")
            secret_path = f.name
        self.addCleanup(os.remove, secret_path)
        xml = VALID_CHOICE_ITEM.replace(
            _XML_DECLARATION,
            _XML_DECLARATION
            + '<!DOCTYPE qti-assessment-item [<!ENTITY e SYSTEM "file://%s">]>'
            % secret_path,
        ).replace("Option A", "Option &e;")
        result = validate_qti_item(xml)
        self.assertFalse(result.is_valid)
        self.assertNotIn(
            "super-secret-value", " ".join(e.message for e in result.errors)
        )

    def test_accepts_entity_in_attribute_value(self):
        xml = VALID_CHOICE_ITEM.replace(
            _XML_DECLARATION, _XML_DECLARATION + _ENTITY_DOCTYPE
        ).replace('title="Sample Item"', 'title="&e;"')
        self.assertTrue(validate_qti_item(xml).is_valid)

    def test_accepts_unused_entity_declaration(self):
        xml = VALID_CHOICE_ITEM.replace(
            _XML_DECLARATION, _XML_DECLARATION + _ENTITY_DOCTYPE
        )
        self.assertTrue(validate_qti_item(xml).is_valid)

    def test_accepts_bare_doctype(self):
        xml = VALID_CHOICE_ITEM.replace(
            _XML_DECLARATION, _XML_DECLARATION + "<!DOCTYPE qti-assessment-item>"
        )
        self.assertTrue(validate_qti_item(xml).is_valid)


MATCH_INTERACTION_ITEM = _item_xml(
    "item_match",
    "Match Item",
    '<qti-response-declaration identifier="RESPONSE" cardinality="multiple" base-type="directedPair">'
    "<qti-correct-response><qti-value>A X</qti-value><qti-value>B Y</qti-value></qti-correct-response>"
    "</qti-response-declaration>",
    '<qti-match-interaction response-identifier="RESPONSE" shuffle="false" max-associations="1">'
    "<qti-prompt>Match the fruit to its color.</qti-prompt>"
    "<qti-simple-match-set>"
    '<qti-simple-associable-choice identifier="A" match-max="1">Apple</qti-simple-associable-choice>'
    '<qti-simple-associable-choice identifier="B" match-max="1">Banana</qti-simple-associable-choice>'
    "</qti-simple-match-set>"
    "<qti-simple-match-set>"
    '<qti-simple-associable-choice identifier="X" match-max="1">Red</qti-simple-associable-choice>'
    '<qti-simple-associable-choice identifier="Y" match-max="1">Yellow</qti-simple-associable-choice>'
    "</qti-simple-match-set>"
    "</qti-match-interaction>",
)

ORDER_INTERACTION_ITEM = _item_xml(
    "item_order",
    "Order Item",
    '<qti-response-declaration identifier="RESPONSE" cardinality="ordered" base-type="identifier">'
    "<qti-correct-response>"
    "<qti-value>step1</qti-value><qti-value>step2</qti-value><qti-value>step3</qti-value>"
    "</qti-correct-response>"
    "</qti-response-declaration>",
    '<qti-order-interaction response-identifier="RESPONSE" shuffle="false" orientation="vertical">'
    "<qti-prompt>Order the steps.</qti-prompt>"
    '<qti-simple-choice identifier="step1" show-hide="show" fixed="false">First</qti-simple-choice>'
    '<qti-simple-choice identifier="step2" show-hide="show" fixed="false">Second</qti-simple-choice>'
    '<qti-simple-choice identifier="step3" show-hide="show" fixed="false">Third</qti-simple-choice>'
    "</qti-order-interaction>",
)


class UncoveredInteractionTypeTests(unittest.TestCase):
    """Interaction types the pydantic models / QTIExerciseGenerator never produce."""

    def test_accepts_match_interaction_item(self):
        result = validate_qti_item(MATCH_INTERACTION_ITEM)
        self.assertTrue(result.is_valid)
        self.assertEqual(result.errors, [])

    def test_accepts_order_interaction_item(self):
        result = validate_qti_item(ORDER_INTERACTION_ITEM)
        self.assertTrue(result.is_valid)
        self.assertEqual(result.errors, [])

    def test_rejects_item_with_unknown_root_element(self):
        result = validate_qti_item('<not-qti identifier="x" />')
        self.assertFalse(result.is_valid)
        self.assertTrue(result.errors)

    def test_accepts_inline_choice_item_with_several_dropdowns(self):
        declaration = (
            '<qti-response-declaration identifier="r1" cardinality="single" base-type="identifier">'
            "<qti-correct-response><qti-value>c2</qti-value></qti-correct-response>"
            "</qti-response-declaration>"
            '<qti-response-declaration identifier="r2" cardinality="single" base-type="identifier" />'
        )
        body = (
            '<p data-studio-prompt="">Fill in the blanks.</p>'
            '<p data-studio-prompt="">Choose well.</p>'
            '<p>The <strong><qti-inline-choice-interaction response-identifier="r1" shuffle="true">'
            '<qti-inline-choice identifier="c1">a</qti-inline-choice>'
            '<qti-inline-choice identifier="c2">b</qti-inline-choice>'
            "</qti-inline-choice-interaction></strong></p>"
            '<ul><li><qti-inline-choice-interaction response-identifier="r2" shuffle="true">'
            '<qti-inline-choice identifier="c3"></qti-inline-choice>'
            "</qti-inline-choice-interaction></li></ul>"
        )
        result = validate_qti_item(
            _item_xml("item_ic", "Inline choice", declaration, body)
        )
        self.assertTrue(result.is_valid)
        self.assertEqual(result.errors, [])

    def test_accepts_inline_choice_sentinel_item(self):
        declaration = ""
        body = (
            '<p data-studio-prompt="">Question</p>'
            "<p>Passage</p>"
            '<p><qti-inline-choice-interaction response-identifier="studio_sentinel" '
            'data-studio-sentinel="">'
            '<qti-inline-choice identifier="studio_sentinel"></qti-inline-choice>'
            "</qti-inline-choice-interaction></p>"
        )
        result = validate_qti_item(
            _item_xml("item_ic_sentinel", "Inline choice", declaration, body)
        )
        self.assertTrue(result.is_valid)
        self.assertEqual(result.errors, [])


# Mirrors what the QTI editor emits for a brand new question, before the author has
# written anything — see createBlankItem.js. Every "New question" click sends this to the
# sync endpoint, which validates it, so the two have to stay in lockstep. It carries the
# scoring outcome but no response processing: it has no correct answer yet to score
# against, and gets the match_correct template once the author marks one.
BLANK_EDITOR_ITEM = (
    '<?xml version="1.0" encoding="UTF-8"?>\n'
    '<qti-assessment-item xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0" '
    'identifier="item_0a8rpumo" title="Question" adaptive="false" time-dependent="false">'
    '<qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="identifier" />'
    '<qti-outcome-declaration identifier="SCORE" cardinality="single" base-type="float" />'
    "<qti-item-body>"
    '<qti-choice-interaction response-identifier="RESPONSE" max-choices="1" shuffle="false" '
    'orientation="vertical">'
    '<qti-simple-choice identifier="choice_oaasu90l" />'
    "</qti-choice-interaction>"
    "</qti-item-body>"
    "</qti-assessment-item>"
)


class BlankEditorItemTests(unittest.TestCase):
    def test_accepts_blank_item_from_editor(self):
        result = validate_qti_item(BLANK_EDITOR_ITEM)
        self.assertTrue(result.is_valid)
        self.assertEqual(result.errors, [])


def _scoring_rule(identifier):
    return (
        "<qti-response-condition><qti-response-if><qti-match>"
        f'<qti-variable identifier="{identifier}"/>'
        f'<qti-correct identifier="{identifier}"/>'
        "</qti-match>"
        '<qti-set-outcome-value identifier="RAW_SCORE"><qti-sum>'
        '<qti-variable identifier="RAW_SCORE"/>'
        '<qti-base-value base-type="float">1.0</qti-base-value>'
        "</qti-sum></qti-set-outcome-value>"
        "</qti-response-if></qti-response-condition>"
    )


# Mirrors what assembleItem.js writes for an item with two responses. The schema does not
# follow outcome references, so the Jest tests are what guard the RAW_SCORE declaration.
MULTI_RESPONSE_EDITOR_ITEM = (
    '<?xml version="1.0" encoding="UTF-8"?>\n'
    '<qti-assessment-item xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0" '
    'identifier="item_k2lm9qaz" title="Question" adaptive="false" time-dependent="false">'
    '<qti-response-declaration identifier="response_xq7tbn2c" cardinality="single" '
    'base-type="identifier">'
    "<qti-correct-response><qti-value>choice_a1b2c3d4</qti-value></qti-correct-response>"
    "</qti-response-declaration>"
    '<qti-response-declaration identifier="response_pw4rzk8d" cardinality="single" '
    'base-type="identifier">'
    "<qti-correct-response><qti-value>choice_m0o0n0aa</qti-value></qti-correct-response>"
    "</qti-response-declaration>"
    '<qti-outcome-declaration identifier="SCORE" cardinality="single" base-type="float"/>'
    '<qti-outcome-declaration identifier="RAW_SCORE" cardinality="single" base-type="float"/>'
    "<qti-item-body><p>The Earth "
    '<qti-inline-choice-interaction response-identifier="response_xq7tbn2c" shuffle="true">'
    '<qti-inline-choice identifier="choice_a1b2c3d4">revolves</qti-inline-choice>'
    '<qti-inline-choice identifier="choice_e5f6g7h8">stays</qti-inline-choice>'
    "</qti-inline-choice-interaction> around the Sun, and the "
    '<qti-inline-choice-interaction response-identifier="response_pw4rzk8d" shuffle="true">'
    '<qti-inline-choice identifier="choice_s0u0n0aa">Sun</qti-inline-choice>'
    '<qti-inline-choice identifier="choice_m0o0n0aa">Moon</qti-inline-choice>'
    "</qti-inline-choice-interaction> orbits the Earth.</p></qti-item-body>"
    "<qti-response-processing>"
    '<qti-set-outcome-value identifier="RAW_SCORE">'
    '<qti-base-value base-type="float">0.0</qti-base-value>'
    "</qti-set-outcome-value>"
    + _scoring_rule("response_xq7tbn2c")
    + _scoring_rule("response_pw4rzk8d")
    + '<qti-set-outcome-value identifier="SCORE"><qti-divide>'
    '<qti-variable identifier="RAW_SCORE"/>'
    '<qti-base-value base-type="float">2.0</qti-base-value>'
    "</qti-divide></qti-set-outcome-value>"
    "</qti-response-processing>"
    "</qti-assessment-item>"
)


class MultiResponseEditorItemTests(unittest.TestCase):
    def test_accepts_generated_response_processing(self):
        result = validate_qti_item(MULTI_RESPONSE_EDITOR_ITEM)
        self.assertTrue(result.is_valid)
        self.assertEqual(result.errors, [])


# The exact document the QTI editor writes back for a converted legacy question whose
# hints it re-serialized - see HintsSection and serialization/hints.js. Assembled from
# named parts because the schema fixes the order of the item's children, and putting the
# catalog on the wrong side of the body is the one mistake this shape can make while
# still looking right.
_HINTED_ITEM_HEAD = (
    '<?xml version="1.0" encoding="UTF-8"?>\n'
    '<qti-assessment-item xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0" '
    'identifier="item-hints" title="Hinted Question" adaptive="false" '
    'time-dependent="false" xml:lang="en">'
    '<qti-response-declaration identifier="RESPONSE" cardinality="single" '
    'base-type="identifier">'
    "<qti-correct-response><qti-value>choice-a</qti-value></qti-correct-response>"
    "</qti-response-declaration>"
)

_HINTED_ITEM_BODY = (
    "<qti-item-body>"
    '<qti-choice-interaction response-identifier="RESPONSE" max-choices="1">'
    "<qti-prompt>Pick one.</qti-prompt>"
    '<qti-simple-choice identifier="choice-a">A</qti-simple-choice>'
    '<qti-simple-choice identifier="choice-b">B</qti-simple-choice>'
    "</qti-choice-interaction>"
    "</qti-item-body>"
)

_HINTED_ITEM_CATALOG = (
    '<qti-catalog-info><qti-catalog id="kolibri-hints">'
    '<qti-card support="ext:kolibri-hint">'
    "<qti-html-content><p>test</p></qti-html-content></qti-card>"
    '<qti-card support="ext:kolibri-hint">'
    "<qti-html-content><p>test2 2</p></qti-html-content></qti-card>"
    '<qti-card support="ext:kolibri-hint">'
    "<qti-html-content><p>test3 3</p></qti-html-content></qti-card>"
    "</qti-catalog></qti-catalog-info>"
)

HINTED_EDITOR_ITEM = (
    _HINTED_ITEM_HEAD
    + _HINTED_ITEM_BODY
    + _HINTED_ITEM_CATALOG
    + "</qti-assessment-item>"
)

CATALOG_BEFORE_BODY_ITEM = (
    _HINTED_ITEM_HEAD
    + _HINTED_ITEM_CATALOG
    + _HINTED_ITEM_BODY
    + "</qti-assessment-item>"
)


class HintedEditorItemTests(unittest.TestCase):
    def test_accepts_hinted_item_from_editor(self):
        result = validate_qti_item(HINTED_EDITOR_ITEM)
        self.assertTrue(result.is_valid)
        self.assertEqual(result.errors, [])

    def test_rejects_catalog_before_item_body(self):
        result = validate_qti_item(CATALOG_BEFORE_BODY_ITEM)
        self.assertFalse(result.is_valid)
        self.assertIn("qti-item-body", result.errors[0].message)


STYLED_ITEM = _item_xml(
    "item_styled",
    "Styled Item",
    '<qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="identifier">'
    "<qti-correct-response><qti-value>choice_0</qti-value></qti-correct-response>"
    "</qti-response-declaration>",
    '<qti-choice-interaction response-identifier="RESPONSE" max-choices="1" min-choices="0" '
    'orientation="vertical">'
    "<qti-prompt>"
    '<p style="text-align: right">Which is <span style="text-decoration: underline">not</span>'
    ' <span style="text-decoration: line-through">wrong</span>?</p>'
    "</qti-prompt>"
    '<qti-simple-choice identifier="choice_0" show-hide="show" fixed="false">Option A</qti-simple-choice>'
    "</qti-choice-interaction>",
)


class StyledItemTests(unittest.TestCase):
    """The QTI 3.0 HTML profile has no <u>, no <s> and no alignment attribute, so the
    editor writes all three as a style. QTI declares no style attribute either, but its
    element definitions carry a lax attribute wildcard that admits one."""

    def test_accepts_style_attribute(self):
        result = validate_qti_item(STYLED_ITEM)
        self.assertTrue(result.is_valid)
        self.assertEqual(result.errors, [])


def test_accepts_mathml_after_editing_prefixed_formula():
    fixture = (
        Path(__file__).parent / "fixtures" / "editor" / "prefixed_mathml_edited.xml"
    )
    result = validate_qti_item(fixture.read_bytes())
    assert result.is_valid, result.errors


class SchemaReuseTests(unittest.TestCase):
    def test_schema_compiled_once_across_multiple_validate_calls(self):
        _compiled_schema.cache_clear()
        self.addCleanup(_compiled_schema.cache_clear)
        validate_qti_item(VALID_CHOICE_ITEM)
        validate_qti_item(MATCH_INTERACTION_ITEM)
        validate_qti_item(ORDER_INTERACTION_ITEM)
        self.assertEqual(_compiled_schema.cache_info().misses, 1)
        self.assertEqual(_compiled_schema.cache_info().hits, 2)
