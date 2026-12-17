import re
import unicodedata
import xml.etree.ElementTree as ET
from xml.sax.saxutils import escape

from latex2mathml.converter import convert
from markdown_it import MarkdownIt
from markdown_it.renderer import RendererProtocol
from markdown_it.rules_block import StateBlock
from markdown_it.rules_inline import StateInline
from markdown_it.token import Token
from markdown_it.utils import EnvType
from markdown_it.utils import OptionsDict
from pydantic import TypeAdapter
from pydantic import ValidationError

from contentcuration.utils.assessment.qti.mathml.core import Annotation
from contentcuration.utils.assessment.qti.mathml.core import Semantics
from contentcuration.utils.assessment.qti.mathml.fields import ColorValue
from contentcuration.utils.assessment.qti.mathml.fields import LengthPercentage


# The QTI 3.0 HTML profile has no <s> or <u>, so a decoration is carried as a style
# on a <span>. Shared with the reverse conversion in qti/html_to_markdown.py and with
# the raw-HTML rewrite in qti/convert.py.
STRIKETHROUGH_DECORATION = "line-through"
UNDERLINE_DECORATION = "underline"

# Regex patterns for $$ delimited math
INLINE_PATTERN = re.compile(r"^\$\$([\s\S]+?)\$\$")
BLOCK_PATTERN = re.compile(r"^\$\$([\s\S]+?)\$\$", re.M)

# Perseus extends the CommonMark image with a trailing size and alignment:
#   ![alt](<checksum>.<ext> =550x364 align=center)
# Neither suffix is valid CommonMark, so the whole construct fails to parse as an
# image and markdown-it emits it as literal text. Mirrors IMAGE_REGEX in the
# editor's TipTapEditor/utils/markdown.js, which reads the same syntax.
SIZED_IMAGE_PATTERN = re.compile(
    r"^!\[(?P<alt>[^\]]*)\]\("
    r"(?P<src>[^\s=)]+)"
    r"(?:\s*=\s*(?P<width>[0-9.]+)x(?P<height>[0-9.]+))?"
    r"(?:\s+align=(?P<align>\w+))?"
    r"\)"
)


def sized_image_func(state: StateInline, silent: bool) -> bool:
    """Parse a Perseus image with a size and/or alignment suffix."""
    if not state.src.startswith("![", state.pos):
        return False

    match = SIZED_IMAGE_PATTERN.match(state.src[state.pos :])
    # Without a suffix this is an ordinary CommonMark image; leave it to the
    # built-in rule, which handles reference links and nested labels too.
    if not match or not (match["width"] or match["align"]):
        return False

    if not silent:
        token = state.push("sized_image", "img", 0)
        # A QTI item references media by bare "<checksum>.<ext>" filename, which
        # publishing rewrites to the package's images/ directory. Legacy markdown
        # writes it under the content-storage placeholder, stripped by the time we
        # get here, so drop any remaining directory the same way the editor does.
        token.attrs = {
            "src": match["src"].rsplit("/", 1)[-1],
            "alt": match["alt"],
        }
        if match["width"]:
            # Perseus allows fractional sizes; HTML's width/height are integers,
            # as is the Img model these end up in.
            token.attrs["width"] = str(round(float(match["width"])))
            token.attrs["height"] = str(round(float(match["height"])))
        # An align suffix is consumed but dropped: QTI's Img has no attribute to
        # carry it, and the reverse conversion does not emit one either.

    state.pos += match.end()
    return True


def math_inline_func(state: StateInline, silent: bool) -> bool:
    """Parse inline math: $$expression$$"""
    if not state.src.startswith("$$", state.pos):
        return False

    match = INLINE_PATTERN.match(state.src[state.pos :])
    if not match:
        return False

    if not silent:
        token = state.push("math_inline", "math", 0)
        token.content = match.group(1)
        token.markup = "$$"

    state.pos += match.end()
    return True


def math_block_func(
    state: StateBlock, begLine: int, endLine: int, silent: bool
) -> bool:
    """Parse block math: $$expression$$"""
    begin = state.bMarks[begLine] + state.tShift[begLine]

    if not state.src.startswith("$$", begin):
        return False

    match = BLOCK_PATTERN.match(state.src[begin:])
    if not match:
        return False

    if not silent:
        token = state.push("math_block", "math", 0)
        token.block = True
        token.content = match.group(1)
        token.markup = "$$"

    # Advance to next line after the math block
    endpos = begin + match.end() - 1
    line = begLine
    while line < endLine:
        if endpos >= state.bMarks[line] and endpos <= state.eMarks[line]:
            state.line = line + 1
            break
        line += 1

    return True


# MathML 3 named space widths (MathML 3 §2.1.5.2), which MathML Core does not define.
NAMED_MATH_SPACES = {
    "thinmathspace": "0.167em",
    "mediummathspace": "0.222em",
    "thickmathspace": "0.278em",
    "negativethinmathspace": "-0.167em",
    "negativemediummathspace": "-0.222em",
    "negativethickmathspace": "-0.278em",
}

_length_percentage = TypeAdapter(LengthPercentage)
_color_value = TypeAdapter(ColorValue)

ATTRIBUTE_TYPES = {
    "width": _length_percentage,
    "height": _length_percentage,
    "depth": _length_percentage,
    "lspace": _length_percentage,
    "linethickness": _length_percentage,
    "voffset": _length_percentage,
    "mathcolor": _color_value,
    "mathbackground": _color_value,
}

SPACING_ATTRIBUTES = ("lspace", "rspace")

TABLE_ATTRIBUTES = (
    "columnalign",
    "columnspacing",
    "rowspacing",
    "rowlines",
    "columnlines",
)

TOKEN_ELEMENTS = {"mi", "mn", "mo", "mtext", "ms"}

MATHVARIANT_STYLES = {
    "bold": "BOLD",
    "italic": "ITALIC",
    "bold-italic": "BOLD ITALIC",
    "double-struck": "DOUBLE-STRUCK",
    "bold-fraktur": "BOLD FRAKTUR",
    "script": "SCRIPT",
    "bold-script": "BOLD SCRIPT",
    "fraktur": "FRAKTUR",
    "sans-serif": "SANS-SERIF",
    "bold-sans-serif": "SANS-SERIF BOLD",
    "sans-serif-italic": "SANS-SERIF ITALIC",
    "sans-serif-bold-italic": "SANS-SERIF BOLD ITALIC",
    "monospace": "MONOSPACE",
}

# Unicode leaves holes in the Mathematical Alphanumeric Symbols block for letters already
# in Letterlike Symbols, e.g. DOUBLE-STRUCK CAPITAL R, BLACK-LETTER CAPITAL C.
LETTERLIKE_STYLES = {"FRAKTUR": "BLACK-LETTER"}
# Unicode fills the MATHEMATICAL ITALIC SMALL H hole with U+210E PLANCK CONSTANT.
LETTERLIKE_NAMES = {"ITALIC SMALL H": "PLANCK CONSTANT"}

UNICODE_NAME_SCRIPT = re.compile(r"^(LATIN|GREEK) | LETTER")

# MathJax reads a digits-only \unicode argument as decimal; latex2mathml reads it as hex.
DECIMAL_UNICODE = re.compile(r"\\unicode\s*\{\s*([0-9]+)\s*\}")
# latex2mathml writes \unicode{<arg>} as "&#x<arg>;" with only a leading "x" stripped,
# e.g. "&#x0x221E;" or "&#xZZ;", which is not well-formed XML.
UNICODE_REFERENCE = re.compile(r"&#x(?:0[xX])?([^;]*);")
HEX_DIGITS = re.compile(r"[0-9a-fA-F]+")


def _is_xml_char(codepoint):
    return (
        codepoint in (0x9, 0xA, 0xD)
        or 0x20 <= codepoint <= 0xD7FF
        or 0xE000 <= codepoint <= 0xFFFD
        or 0x10000 <= codepoint <= 0x10FFFF
    )


def _unicode_reference(match):
    if HEX_DIGITS.fullmatch(match[1]) and _is_xml_char(int(match[1], 16)):
        return f"&#x{match[1]};"
    return escape(match[0])


def _decimal_unicode_to_hex(match):
    return f"\\unicode{{x{int(match[1]):X}}}"


def _is_valid(type_adapter, value):
    try:
        type_adapter.validate_python(value)
    except ValidationError:
        return False
    return True


def _math_alphanumeric(char, style):
    suffix = UNICODE_NAME_SCRIPT.sub("", unicodedata.name(char, ""))
    letterlike_style = LETTERLIKE_STYLES.get(style, style)
    letterlike_name = f"{letterlike_style} {suffix}"
    for name in (
        f"MATHEMATICAL {style} {suffix}",
        LETTERLIKE_NAMES.get(letterlike_name, letterlike_name),
    ):
        try:
            styled = unicodedata.lookup(name)
        except KeyError:
            continue
        if unicodedata.normalize("NFKC", styled) == char:
            return styled
    return char


def _apply_mathvariant(element):
    mathvariant = element.attrib.pop("mathvariant", None)
    if mathvariant == "normal" and element.tag == "mi":
        element.set("mathvariant", mathvariant)
    style = MATHVARIANT_STYLES.get(mathvariant)
    if style and element.text:
        element.text = "".join(_math_alphanumeric(c, style) for c in element.text)


def _operator_core(element):
    while element.tag == "mrow" and len(element) == 1:
        element = element[0]
    return element if element.tag == "mo" else None


def _token_to_mrow(element):
    is_operator = element.tag == "mo"
    if is_operator:
        spacing = {
            name: element.get(name)
            for name in SPACING_ATTRIBUTES
            if name in element.attrib
        }
    else:
        spacing = {name: "0em" for name in SPACING_ATTRIBUTES}
    element.tag = "mrow"
    element.attrib.clear()
    core = _operator_core(element)
    if core is not None:
        core.attrib.update(spacing)
    elif is_operator:
        if "lspace" in spacing:
            element.insert(0, ET.Element("mspace", width=spacing["lspace"]))
        if "rspace" in spacing:
            element.append(ET.Element("mspace", width=spacing["rspace"]))


def _conform_to_mathml_core(math_element):
    for element in list(math_element.iter()):
        if element.tag == "menclose":
            notation = element.get("notation", "")
            element.tag = "mrow"
            element.attrib.clear()
            if "strike" in notation:
                element.set("style", f"text-decoration: {STRIKETHROUGH_DECORATION};")
        elif element.tag in TOKEN_ELEMENTS and len(element):
            _token_to_mrow(element)
        _apply_mathvariant(element)
        for name in ("border-color", *TABLE_ATTRIBUTES):
            element.attrib.pop(name, None)
        for name in ATTRIBUTE_TYPES.keys() & element.attrib.keys():
            value = NAMED_MATH_SPACES.get(element.get(name), element.get(name))
            if _is_valid(ATTRIBUTE_TYPES[name], value):
                element.set(name, value)
            else:
                del element.attrib[name]


def _convert(latex, inline=True):
    # Remove the namespace declaration for cleaner output
    hex_latex = DECIMAL_UNICODE.sub(_decimal_unicode_to_hex, latex)
    markup = convert(hex_latex, display="inline" if inline else "block").replace(
        ' xmlns="http://www.w3.org/1998/Math/MathML"', ""
    )
    markup = UNICODE_REFERENCE.sub(_unicode_reference, markup)
    # By default latex2mathml encodes operators that don't need to be encoded
    # so we parse it with ElementTree and turn it back into a string here for consistency.
    math_element = ET.fromstring(markup)
    _conform_to_mathml_core(math_element)

    # Create LaTeX annotation
    latex_annotation_element = Annotation(
        encoding="application/x-tex", children=[latex]
    ).to_element()

    semantics_element = Semantics().to_element()
    for child in math_element:
        math_element.remove(child)
        semantics_element.append(child)
    semantics_element.append(latex_annotation_element)
    math_element.append(semantics_element)

    return ET.tostring(math_element, encoding="unicode")


def render_math_inline(
    self: RendererProtocol,
    tokens: list[Token],
    idx: int,
    options: OptionsDict,
    env: EnvType,
) -> str:
    """Render inline math to MathML"""
    return _convert(tokens[idx].content)


def render_math_block(
    self: RendererProtocol,
    tokens: list[Token],
    idx: int,
    options: OptionsDict,
    env: EnvType,
) -> str:
    """Render block math to MathML"""
    return _convert(tokens[idx].content, inline=False)


def texmath_to_mathml_plugin(md: MarkdownIt) -> None:
    """Simple plugin for parsing TeX math with $$ delimiters.

    Converts inline and block math expressions to MathML using latex2mathml.
    """
    # Register parsing rules
    md.inline.ruler.before("escape", "math_inline", math_inline_func)
    md.block.ruler.before("fence", "math_block", math_block_func)

    # Register renderers
    md.add_render_rule("math_inline", render_math_inline)
    md.add_render_rule("math_block", render_math_block)


def render_strikethrough_open(
    self: RendererProtocol,
    tokens: list[Token],
    idx: int,
    options: OptionsDict,
    env: EnvType,
) -> str:
    return f'<span style="text-decoration: {STRIKETHROUGH_DECORATION};">'


def render_strikethrough_close(
    self: RendererProtocol,
    tokens: list[Token],
    idx: int,
    options: OptionsDict,
    env: EnvType,
) -> str:
    return "</span>"


def strikethrough_as_style_plugin(md: MarkdownIt) -> None:
    """Render ``~~…~~`` as a decorated span rather than the default ``<s>``.

    The QTI 3.0 HTML profile has no ``<s>``, so an item carrying one is rejected
    by the item schema. It does have ``<span>``, and the schema admits a ``style``
    attribute through its lax wildcard, so the decoration travels as a style.

    ``underline_as_style_plugin`` is its counterpart for ``__…__``. An author's raw
    ``<s>`` or ``<u>`` is neither: markdown-it passes raw HTML through as an opaque
    chunk with no token to hang a render rule on, so those are rewritten a layer
    later, in ``qti/convert.py``.
    """
    md.add_render_rule("s_open", render_strikethrough_open)
    md.add_render_rule("s_close", render_strikethrough_close)


# CommonMark spells strong two ways, and markdown-it records which one it parsed on
# the token's markup. Perseus splits them: ``**`` is strong, ``__`` is an underline.
UNDERLINE_MARKUP = "__"


def render_strong_open(
    self: RendererProtocol,
    tokens: list[Token],
    idx: int,
    options: OptionsDict,
    env: EnvType,
) -> str:
    if tokens[idx].markup == UNDERLINE_MARKUP:
        return f'<span style="text-decoration: {UNDERLINE_DECORATION};">'
    return self.renderToken(tokens, idx, options, env)


def render_strong_close(
    self: RendererProtocol,
    tokens: list[Token],
    idx: int,
    options: OptionsDict,
    env: EnvType,
) -> str:
    if tokens[idx].markup == UNDERLINE_MARKUP:
        return "</span>"
    return self.renderToken(tokens, idx, options, env)


def underline_as_style_plugin(md: MarkdownIt) -> None:
    """Render ``__…__`` as an underlined span rather than the default ``<strong>``.

    CommonMark reads ``__x__`` as strong, but Perseus simple-markdown — which
    renders every legacy Studio exercise in Kolibri — reads it as ``<u>``, and the
    editor writes its underline mark that way to match. Reading it as strong here
    would turn an author's underline into bold on the way into a QTI item.

    ``**x**`` keeps its ``<strong>``: the two spellings are distinguished by the
    token's ``markup``, so only the underscore form is diverted.
    """
    md.add_render_rule("strong_open", render_strong_open)
    md.add_render_rule("strong_close", render_strong_close)


def sized_image_plugin(md: MarkdownIt) -> None:
    """Plugin for Perseus images carrying a size and/or alignment suffix.

    The token renders through the renderer's generic path, which emits the tag and
    its attributes, so no render rule of its own is needed.
    """
    md.inline.ruler.before("image", "sized_image", sized_image_func)


md = (
    MarkdownIt("gfm-like")
    .disable("linkify")
    .use(texmath_to_mathml_plugin)
    .use(sized_image_plugin)
    .use(strikethrough_as_style_plugin)
    .use(underline_as_style_plugin)
)


def render_markdown(markdown):
    return md.render(markdown)
