import base64
import logging
import math
import re
from dataclasses import dataclass
from dataclasses import field
from decimal import Decimal
from typing import Any
from typing import Dict
from typing import List
from typing import Optional
from typing import Tuple

from le_utils.constants import exercises
from lxml import etree

from contentcuration.utils.assessment.markdown import render_markdown
from contentcuration.utils.assessment.markdown import STRIKETHROUGH_DECORATION
from contentcuration.utils.assessment.markdown import UNDERLINE_DECORATION
from contentcuration.utils.assessment.qti.assessment_item import AssessmentItem
from contentcuration.utils.assessment.qti.assessment_item import BaseValue
from contentcuration.utils.assessment.qti.assessment_item import CorrectResponse
from contentcuration.utils.assessment.qti.assessment_item import FieldValue
from contentcuration.utils.assessment.qti.assessment_item import ItemBody
from contentcuration.utils.assessment.qti.assessment_item import MapEntry
from contentcuration.utils.assessment.qti.assessment_item import Mapping
from contentcuration.utils.assessment.qti.assessment_item import OutcomeDeclaration
from contentcuration.utils.assessment.qti.assessment_item import ResponseCondition
from contentcuration.utils.assessment.qti.assessment_item import ResponseDeclaration
from contentcuration.utils.assessment.qti.assessment_item import ResponseElse
from contentcuration.utils.assessment.qti.assessment_item import ResponseIf
from contentcuration.utils.assessment.qti.assessment_item import ResponseProcessing
from contentcuration.utils.assessment.qti.assessment_item import SetOutcomeValue
from contentcuration.utils.assessment.qti.assessment_item import Value
from contentcuration.utils.assessment.qti.assessment_item import Variable
from contentcuration.utils.assessment.qti.base import ElementTreeBase
from contentcuration.utils.assessment.qti.catalog import Card
from contentcuration.utils.assessment.qti.catalog import Catalog
from contentcuration.utils.assessment.qti.catalog import CatalogInfo
from contentcuration.utils.assessment.qti.catalog import HtmlContent
from contentcuration.utils.assessment.qti.constants import ALLOWED_STYLE_PROPERTIES
from contentcuration.utils.assessment.qti.constants import BaseType
from contentcuration.utils.assessment.qti.constants import Cardinality
from contentcuration.utils.assessment.qti.constants import Orientation
from contentcuration.utils.assessment.qti.constants import ShowHide
from contentcuration.utils.assessment.qti.html import Div
from contentcuration.utils.assessment.qti.html import FlowContentList
from contentcuration.utils.assessment.qti.html import P
from contentcuration.utils.assessment.qti.interaction_types.custom import (
    CustomInteraction,
)
from contentcuration.utils.assessment.qti.interaction_types.simple import (
    ChoiceInteraction,
)
from contentcuration.utils.assessment.qti.interaction_types.simple import SimpleChoice
from contentcuration.utils.assessment.qti.interaction_types.text_based import (
    TextEntryInteraction,
)
from contentcuration.utils.assessment.qti.prompt import Prompt
from contentcuration.utils.assessment.qti.validation import secure_parser
from contentcuration.utils.parser import extract_value


choice_interactions = {
    exercises.MULTIPLE_SELECTION,
    exercises.SINGLE_SELECTION,
    "true_false",
}
text_entry_interactions = {exercises.INPUT_QUESTION, exercises.FREE_RESPONSE}

_QTI_ID_PATTERN = re.compile(r"K[A-Za-z0-9_-]{22}")


def hex_to_qti_id(hex_string):
    """
    Encode a 32 digit hex to a 22 character base64 encoded id and a K prefix.
    """
    bytes_data = bytes.fromhex(hex_string)
    return f"K{base64.urlsafe_b64encode(bytes_data).decode('ascii').rstrip('=')}"


def qti_id_to_hex(qti_id):
    """
    Reverse of `hex_to_qti_id`.

    :raises ValueError: for an id `hex_to_qti_id` cannot have produced.
    """
    if qti_id and _QTI_ID_PATTERN.fullmatch(qti_id):
        hex_string = base64.urlsafe_b64decode(f"{qti_id[1:]}==").hex()
        if hex_to_qti_id(hex_string) == qti_id:
            return hex_string
    raise ValueError(f"'{qti_id}' does not encode an assessment_id")


@dataclass(frozen=True)
class LegacyAssessmentItem:
    type: str
    question: str
    answers: List[Dict[str, Any]]
    randomize: bool
    assessment_id: str
    title: str
    language: str
    hints: List[Dict[str, Any]] = field(default_factory=list)


@dataclass(frozen=True)
class QTIConversionResult:
    identifier: str
    xml: str
    file_dependencies: List[str]


# Tags the QTI 3.0 HTML profile has no element for, but whose rendering is a text
# decoration a <span> can carry as a style. `render_markdown` writes the
# strikethrough it parses as such a span already; these are the ones an author typed
# as raw HTML, which the renderer passes through untouched.
_DECORATION_TAGS = {
    "s": STRIKETHROUGH_DECORATION,
    "del": STRIKETHROUGH_DECORATION,
    "strike": STRIKETHROUGH_DECORATION,
    "u": UNDERLINE_DECORATION,
    "ins": UNDERLINE_DECORATION,
}

# Tags with nothing left to express them: the profile has no element, and no single
# style declaration says what they mean. The text survives, the tag does not. An
# anchor has nothing to navigate to on a device with no internet access.
_UNWRAPPED_TAGS = ("a", "mark")


def _filter_style(element) -> None:
    """Reduce an element's style to the declarations Kolibri will render.

    The property name is lowercased on the way out. CSS does not care, but the
    reverse conversion in ``html_to_markdown`` and Kolibri's own allowlist both
    match a property by name, so an authored ``TEXT-DECORATION`` leaves here in the
    one spelling everything downstream looks for. The value is passed through
    untouched: nothing reads it by name, and normalizing it would edit content.
    """
    kept = "; ".join(
        f"{prop.strip().lower()}:{value}"
        for prop, sep, value in (
            declaration.partition(":")
            for declaration in element.get("style", "").split(";")
        )
        if sep and prop.strip().lower() in ALLOWED_STYLE_PROPERTIES
    )
    if kept:
        element.set("style", f"{kept};")
    else:
        element.attrib.pop("style", None)


def _add_decoration(element, decoration: str) -> None:
    """Add a text decoration to an element, keeping any the style already sets.

    Merged into one declaration rather than appended as a second: two
    ``text-decoration`` declarations do not stack in CSS, the last one simply wins,
    so a tag carrying its own decoration would lose it. One declaration holding both
    keywords is what a browser renders and what ``_text_decorations`` reads back.
    """
    kept = []
    decorations = [decoration]
    for declaration in element.get("style", "").split(";"):
        prop, sep, value = declaration.partition(":")
        if not sep:
            continue
        if prop.strip() == "text-decoration":
            decorations = value.split() + decorations
        else:
            kept.append(declaration.strip())
    kept.append("text-decoration: {}".format(" ".join(dict.fromkeys(decorations))))
    element.set("style", "; ".join(kept) + ";")


def _adapt_unsupported_markup(markup: str) -> str:
    """
    Rewrite every tag a QTI item body cannot carry, keeping its content.

    Runs on the rendered markup, so tags typed as raw HTML are adapted too — an
    author's own style attribute included, which is filtered rather than refused.
    """
    root = etree.fromstring(f"<root>{markup}</root>", secure_parser())
    for element in list(root.iter("*")):
        if element.get("style") is not None:
            _filter_style(element)
    for element in list(root.iter(*_DECORATION_TAGS)):
        _add_decoration(element, _DECORATION_TAGS[element.tag])
        element.tag = "span"
    etree.strip_tags(root, *_UNWRAPPED_TAGS)
    return (root.text or "") + "".join(
        etree.tostring(child, encoding="unicode") for child in root
    )


def _create_html_content_from_text(text: str) -> FlowContentList:
    """Convert text content to QTI HTML flow content."""
    if not text.strip():
        return []
    markup = _adapt_unsupported_markup(render_markdown(text))
    return ElementTreeBase.from_string(markup)


def _create_catalog_info(item: LegacyAssessmentItem) -> Optional[CatalogInfo]:
    """Build the dormant hint catalog, or None if the item has no usable hints."""
    try:
        sorted_hints = sorted(item.hints, key=lambda hint: hint.get("order", 0))
    except TypeError:
        # A mixed-type or otherwise incomparable "order" value must not crash
        # the channel publish - fall back to input order, same as base.py's
        # ExerciseArchiveGenerator._sort_by_order.
        logging.warning(
            "Unable to sort hints for assessment item %s, leaving unsorted.",
            item.assessment_id,
        )
        sorted_hints = item.hints
    cards = []
    for hint in sorted_hints:
        text = hint.get("hint")
        if not text or not text.strip():
            # Log + skip rather than crash the channel publish or emit an
            # empty card - matches the per-item log+skip preference.
            logging.warning(
                "Skipping hint with no text for assessment item %s",
                item.assessment_id,
            )
            continue
        cards.append(
            Card(
                html_content=HtmlContent(children=_create_html_content_from_text(text))
            )
        )
    if not cards:
        return None
    return CatalogInfo(catalog=[Catalog(id_="kolibri-hints", card=cards)])


def _response_declaration(
    cardinality: Cardinality,
    base_type: BaseType,
    correct_values: List[Value],
    mapping: Optional[Mapping] = None,
) -> ResponseDeclaration:
    return ResponseDeclaration(
        identifier="RESPONSE",
        cardinality=cardinality,
        base_type=base_type,
        correct_response=CorrectResponse(value=correct_values)
        if correct_values
        else None,
        mapping=mapping,
    )


def accepted_answers(answers: List[Dict[str, Any]]) -> List[str]:
    """
    Text of each correct answer. Blank and JSON false answers are dropped, as
    the export path does; an answer with no "correct" key counts as correct.
    """
    accepted = []
    for answer in answers:
        value = answer.get("answer")
        if value is None or value is False or not answer.get("correct", True):
            continue
        text = str(value).strip()
        if text:
            accepted.append(text)
    return accepted


def is_answerless_input(item_type: str, answers: List[Dict[str, Any]]) -> bool:
    return item_type == exercises.INPUT_QUESTION and not accepted_answers(answers)


# Decimal literals Kolibri's Number() reads that extract_value does not, e.g. +3, 1E3.
_JS_NUMBER = re.compile(r"[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?", re.ASCII)


def format_number(answer: str) -> Optional[str]:
    """
    The answer in xsd:double form, or None if it is not a finite number. Written
    as JS Number#toString writes it, since Kolibri looks up map keys that way.
    """
    number = extract_value(answer)
    if number is None and _JS_NUMBER.fullmatch(answer):
        number = float(answer)
    if number is None or not math.isfinite(number):
        return None
    if number == 0:
        return "0"
    if 1e-6 <= abs(number) < 1e21:
        return format(Decimal(repr(number)).normalize(), "f")
    mantissa, exponent = repr(number).split("e")
    return f"{mantissa}e{int(exponent):+d}"


def is_finite_double(value: str) -> bool:
    return bool(_JS_NUMBER.fullmatch(value)) and format_number(value) is not None


def _create_choice_interaction_and_response(
    item: LegacyAssessmentItem,
) -> Tuple[ChoiceInteraction, ResponseDeclaration]:
    """Create a QTI choice interaction for multiple choice questions."""
    multiple_select = item.type == exercises.MULTIPLE_SELECTION

    prompt = Prompt(children=_create_html_content_from_text(item.question))

    # Every newly added question starts answerless, but the XSD requires at least one
    # qti-simple-choice. Stand in the single empty choice the QTI editor opens a new
    # choice interaction with.
    answers = item.answers or [{}]

    choices = []
    correct_values = []
    for i, answer in enumerate(answers):
        choice_id = f"choice_{i}"
        text = answer.get("answer")
        choice_content = _create_html_content_from_text(
            "" if text is None else str(text)
        )

        choice = SimpleChoice(
            identifier=choice_id,
            children=choice_content,
            show_hide=ShowHide.SHOW,
            fixed=False,
        )
        choices.append(choice)

        if answer.get("correct", False):
            correct_values.append(Value(value=choice_id))

    response_declaration = _response_declaration(
        Cardinality.MULTIPLE if multiple_select else Cardinality.SINGLE,
        BaseType.IDENTIFIER,
        correct_values,
    )

    interaction = ChoiceInteraction(
        response_identifier="RESPONSE",
        prompt=prompt,
        answers=choices,
        shuffle=item.randomize,
        max_choices=len(choices) if multiple_select else 1,
        min_choices=0,
        orientation=Orientation.VERTICAL,
    )
    return interaction, response_declaration


def _create_text_entry_interaction_and_response(
    item: LegacyAssessmentItem,
) -> Tuple[Div, ResponseDeclaration]:
    prompt = _create_html_content_from_text(item.question)
    interaction_element = TextEntryInteraction(
        response_identifier="RESPONSE",
        expected_length=50,  # Default expected length
        placeholder_text="Enter your answer here",
    )
    # Text entry interaction is an inline element, so wrap it in a paragraph tag.
    interaction_element = P(children=[interaction_element])
    # prompt is already a list of elements, so just append the interaction to it.
    prompt.append(interaction_element)
    interaction = Div(children=prompt)

    answers = accepted_answers(item.answers)
    numbers = [format_number(answer) for answer in answers]
    # An answerless input question is float, so publish can tell it from free
    # response and skip it.
    is_numeric = all(numbers) and (answers or item.type == exercises.INPUT_QUESTION)
    base_type = BaseType.FLOAT if is_numeric else BaseType.STRING
    answers = list(dict.fromkeys(numbers if is_numeric else answers))

    # Any one accepted answer scores full marks, case-sensitively as
    # match_correct scores a single answer.
    mapping = (
        Mapping(
            map_entries=[
                MapEntry(map_key=answer, mapped_value=1.0, case_sensitive=True)
                for answer in answers
            ]
        )
        if len(answers) > 1
        else None
    )
    response_declaration = _response_declaration(
        Cardinality.SINGLE,
        base_type,
        [Value(value=answer) for answer in answers[:1]],
        mapping=mapping,
    )
    return interaction, response_declaration


def build_perseus_custom_interaction_item(
    assessment_id: str, perseus_path: str, title: str, language: str
) -> QTIConversionResult:
    """
    Wrap a raw Perseus question in a schema-valid ``qti-assessment-item`` whose
    body is a single ``qti-custom-interaction`` (``data-type="perseus"``).

    The host's Perseus renderer owns rendering and grading, but the result is
    handled as a complete QTI question. The renderer reports its outcome through
    the ``RESPONSE`` variable as a record with fields ``correct`` (boolean),
    ``simpleAnswer`` (string) and ``answerState`` (an arbitrary object). The
    record declaration specifies no schema, so each field carries its own
    base-type at runtime and ``answerState`` need not be stringified.
    Response processing reads the ``correct`` field and sets
    the ``SCORE`` outcome to 1 (correct) or 0 (incorrect) - the standard
    correct/incorrect grading, expressed inline because no standard response
    processing template can inspect a record field.

    The Perseus JSON and its assets are declared as package files by the
    generator, not tracked from this XML, so ``file_dependencies`` is empty.
    """
    identifier = hex_to_qti_id(assessment_id)

    item = AssessmentItem(
        identifier=identifier,
        title=title,
        xml__lang=language,
        adaptive=False,
        time_dependent=False,
        response_declaration=[
            ResponseDeclaration(
                identifier="RESPONSE",
                cardinality=Cardinality.RECORD,
            )
        ],
        outcome_declaration=[
            OutcomeDeclaration(
                identifier="SCORE",
                cardinality=Cardinality.SINGLE,
                base_type=BaseType.FLOAT,
            )
        ],
        item_body=ItemBody(
            children=[
                CustomInteraction(
                    response_identifier="RESPONSE",
                    data_type="perseus",
                    data_perseus_path=perseus_path,
                )
            ]
        ),
        response_processing=ResponseProcessing(
            children=[
                ResponseCondition(
                    response_if=ResponseIf(
                        field_value=FieldValue(
                            field_identifier="correct",
                            variable=Variable(identifier="RESPONSE"),
                        ),
                        set_outcome_value=SetOutcomeValue(
                            identifier="SCORE",
                            base_value=BaseValue(base_type=BaseType.FLOAT, value="1"),
                        ),
                    ),
                    response_else=ResponseElse(
                        set_outcome_value=SetOutcomeValue(
                            identifier="SCORE",
                            base_value=BaseValue(base_type=BaseType.FLOAT, value="0"),
                        ),
                    ),
                )
            ]
        ),
    )

    xml = f'<?xml version="1.0" encoding="UTF-8"?>\n{item.to_xml_string()}'

    return QTIConversionResult(identifier=identifier, xml=xml, file_dependencies=[])


def convert_legacy_assessment_item_to_qti(
    item: LegacyAssessmentItem,
) -> QTIConversionResult:
    if item.type in choice_interactions:
        interaction, response_declaration = _create_choice_interaction_and_response(
            item
        )
    elif item.type in text_entry_interactions:
        interaction, response_declaration = _create_text_entry_interaction_and_response(
            item
        )
    else:
        raise ValueError(f"Unsupported question type: {item.type}")

    item_body = ItemBody(children=[interaction])

    outcome_declaration = OutcomeDeclaration(
        identifier="SCORE", cardinality=Cardinality.SINGLE, base_type=BaseType.FLOAT
    )

    template = "map_response" if response_declaration.mapping else "match_correct"
    response_processing = ResponseProcessing(
        template=f"https://purl.imsglobal.org/spec/qti/v3p0/rptemplates/{template}.xml"
    )

    qti_item_id = hex_to_qti_id(item.assessment_id)

    qti_item = AssessmentItem(
        identifier=qti_item_id,
        title=item.title,
        xml__lang=item.language,
        adaptive=False,
        time_dependent=False,
        response_declaration=[response_declaration],
        outcome_declaration=[outcome_declaration],
        item_body=item_body,
        catalog_info=_create_catalog_info(item),
        response_processing=response_processing,
    )

    xml_content = qti_item.to_xml_string()
    full_xml = f'<?xml version="1.0" encoding="UTF-8"?>\n{xml_content}'

    return QTIConversionResult(
        identifier=qti_item_id,
        xml=full_xml,
        file_dependencies=qti_item.get_file_dependencies(),
    )
