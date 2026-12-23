import threading
from dataclasses import dataclass
from dataclasses import field
from functools import lru_cache
from io import BytesIO
from pathlib import Path
from typing import List
from typing import Union

from lxml import etree


SCHEMA_DIR = Path(__file__).parent / "schema" / "xsd"
ITEM_SCHEMA_PATH = SCHEMA_DIR / "imsqti_itemv3p0p1_v1p0.xsd"
PRESENTATION_MATHML_SCHEMA_PATH = SCHEMA_DIR / "mathml3-presentation-only.xsd"

# lxml's XMLSchema.validate() writes results to the schema object's shared
# error_log, so concurrent validate() calls on the same cached schema instance
# (reused across items per the module's design) can read each other's errors.
# Serialize validate + error_log read to keep results correctly attributed.
_VALIDATION_LOCK = threading.Lock()


@lru_cache(maxsize=1)
def _compiled_schema() -> etree.XMLSchema:
    schema_doc = etree.parse(str(ITEM_SCHEMA_PATH))
    return etree.XMLSchema(schema_doc)


@lru_cache(maxsize=1)
def _presentation_mathml_schema() -> etree.XMLSchema:
    return etree.XMLSchema(etree.parse(str(PRESENTATION_MATHML_SCHEMA_PATH)))


@dataclass(frozen=True)
class QTIValidationError:
    message: str
    line: int
    column: int


@dataclass(frozen=True)
class QTIValidationResult:
    is_valid: bool
    errors: List[QTIValidationError] = field(default_factory=list)


def secure_parser() -> etree.XMLParser:
    # resolve_entities=False + load_dtd=False blocks XXE/entity-expansion attacks;
    # no_network=True blocks remote schemaLocation/entity fetches. QTI reaches this
    # validator from ricecooker uploads and direct sync-API writes, not just the
    # editor, so the input here is untrusted.
    #
    # Unlike the compiled schema (expensive to build, so cached), a fresh
    # XMLParser is cheap to construct. lxml serializes each parser instance's
    # use internally, so a single cached instance would needlessly serialize
    # concurrent parses across threads — build a new one per call instead.
    return etree.XMLParser(
        resolve_entities=False, no_network=True, load_dtd=False, huge_tree=False
    )


def parse_qti_xml(xml: Union[str, bytes]) -> etree._Element:
    if isinstance(xml, str):
        # lxml refuses text that carries an encoding declaration.
        xml = xml.encode("utf-8")
    doc = etree.parse(BytesIO(xml), parser=secure_parser())
    # Unresolved entity nodes crash schema validation and derivation.
    entity = next(doc.iter(etree.Entity), None)
    if entity is not None:
        raise etree.XMLSyntaxError(
            "entity references are not supported", 0, entity.sourceline or 0, 1
        )
    return doc


def is_valid_presentation_mathml(xml: Union[str, bytes]) -> bool:
    try:
        doc = parse_qti_xml(xml)
    except etree.XMLSyntaxError:
        return False
    return _presentation_mathml_schema().validate(doc)


def validate_qti_item(xml: Union[str, bytes]) -> QTIValidationResult:
    try:
        doc = parse_qti_xml(xml)
    except etree.XMLSyntaxError as exc:
        return QTIValidationResult(
            is_valid=False,
            errors=[
                QTIValidationError(
                    message=exc.msg, line=exc.lineno or 0, column=exc.offset or 0
                )
            ],
        )

    schema = _compiled_schema()
    with _VALIDATION_LOCK:
        is_valid = schema.validate(doc)
        errors = [
            QTIValidationError(message=err.message, line=err.line, column=err.column)
            for err in schema.error_log
        ]
    return QTIValidationResult(is_valid=is_valid, errors=errors)
