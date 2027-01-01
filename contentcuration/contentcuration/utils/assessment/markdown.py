import logging
import re
import unicodedata
import xml.etree.ElementTree as ET
from collections import Counter
from collections import UserDict
from itertools import chain
from itertools import pairwise

from latex2mathml.converter import Converter
from markdown_it import MarkdownIt
from markdown_it.common.utils import escapeHtml
from markdown_it.renderer import RendererProtocol
from markdown_it.rules_block import StateBlock
from markdown_it.rules_inline import StateInline
from markdown_it.token import Token
from markdown_it.utils import EnvType
from markdown_it.utils import OptionsDict
from PIL import ImageColor

from contentcuration.utils.assessment.qti.base import ElementTreeBase
from contentcuration.utils.assessment.qti.mathml.core import Annotation
from contentcuration.utils.assessment.qti.mathml.core import Semantics
from contentcuration.utils.assessment.qti.validation import is_valid_presentation_mathml


logger = logging.getLogger(__name__)

# The QTI 3.0 HTML profile has no <s> or <u>, so a decoration is carried as a style
# on a <span>. Shared with the reverse conversion in qti/html_to_markdown.py and with
# the raw-HTML rewrite in qti/convert.py.
STRIKETHROUGH_DECORATION = "line-through"
UNDERLINE_DECORATION = "underline"

# Set by the QTI editor's TipTapEditor/extensions/Math.js.
LATEX_ATTRIBUTE = "data-latex"

# Regex patterns for $$ delimited math
INLINE_PATTERN = re.compile(r"^\$\$([\s\S]+?)\$\$")
BLOCK_PATTERN = re.compile(r"^\$\$((?:(?!\$\$)[\s\S])+)\$\$[ \t]*$", re.M)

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

    source = state.getLines(begLine, endLine, state.blkIndent, False)
    match = BLOCK_PATTERN.match(source.lstrip())
    if not match:
        return False

    if not silent:
        token = state.push("math_block", "math", 0)
        token.block = True
        token.content = match.group(1)
        token.markup = "$$"

    # Advance to next line after the math block
    state.line = begLine + match[0].count("\n") + 1

    return True


# MathML 3 named space widths (MathML 3 §2.1.5.2), which MathML Core does not define.
NAMED_MATH_SPACES = {
    "thinmathspace": "0.167em",
    "thickmathspace": "0.278em",
    "negativethinmathspace": "-0.167em",
    "negativemediummathspace": "-0.222em",
    "negativethickmathspace": "-0.278em",
}

SPACING_ATTRIBUTES = ("lspace", "rspace")

TOKEN_ELEMENTS = {"mi", "mo"}

MATHVARIANT_STYLES = {
    "bold": "BOLD",
    "italic": "ITALIC",
    "bold-italic": "BOLD ITALIC",
    "double-struck": "DOUBLE-STRUCK",
    "script": "SCRIPT",
    "fraktur": "FRAKTUR",
    "sans-serif": "SANS-SERIF",
    "sans-serif-italic": "SANS-SERIF ITALIC",
    "monospace": "MONOSPACE",
}

STYLE_NAME = re.compile(
    r"(?:MATHEMATICAL )?"
    r"((?:(?:BOLD|ITALIC|DOUBLE-STRUCK|SCRIPT|FRAKTUR|BLACK-LETTER|SANS-SERIF|MONOSPACE) )+)"
)


def _index_styled_characters():
    # Unicode names U+210E, the italic h, PLANCK CONSTANT.
    styled = {("ITALIC", "h"): "\u210e"}
    # Letterlike Symbols fill the holes in Mathematical Alphanumeric Symbols. A few, such
    # as U+2113 SCRIPT SMALL L, have a counterpart there.
    for codepoint in chain(range(0x2100, 0x2150), range(0x1D400, 0x1D800)):
        char = chr(codepoint)
        name = STYLE_NAME.match(unicodedata.name(char, ""))
        kind, _, base = unicodedata.decomposition(char).partition(" ")
        if name and kind == "<font>":
            style = name[1].strip().replace("BLACK-LETTER", "FRAKTUR")
            styled[style, chr(int(base, 16))] = char
    return styled


STYLED_CHARACTERS = _index_styled_characters()

# latex2mathml sets \mathnormal upright, but TeX defines it as the default italic math font.
MATHNORMAL = re.compile(r"(?<!\\)((?:\\\\)*)\\mathnormal(?![a-zA-Z])")
# MathJax reads a digits-only \unicode argument as decimal; latex2mathml reads it as hex.
DECIMAL_UNICODE = re.compile(r"\\unicode\s*\{\s*([0-9]+)\s*\}")


def _decimal_unicode_to_hex(match):
    return f"\\unicode{{x{int(match[1]):X}}}"


def _apply_mathvariant(element):
    style = MATHVARIANT_STYLES.get(element.get("mathvariant"))
    if style and element.text and element.tag != "mtext":
        element.text = "".join(
            STYLED_CHARACTERS.get((style, char), char) for char in element.text
        )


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
        columnalign = element.attrib.pop("columnalign", None)
        if columnalign:
            element.set("style", f"text-align: {columnalign};")
        for name, value in element.attrib.items():
            element.set(name, NAMED_MATH_SPACES.get(value, value))
        for name in ElementTreeBase.invalid_attributes(element):
            del element.attrib[name]


class MathConversionError(ValueError):
    pass


MAX_EXPANDED_LENGTH = 20_000


# latex2mathml caps only the depth of macro expansion, and restarts it in each brace group.
class _BoundedMacros(UserDict):
    def __init__(self, latex):
        super().__init__()
        self._expanded_length = len(latex)

    def __getitem__(self, name):
        macro = super().__getitem__(name)
        body, _ = macro
        uses = Counter(
            int(number)
            for marker, number in pairwise(body)
            if marker == "#" and number.isdecimal()
        )
        copies = max(uses.values(), default=0)
        # latex2mathml substitutes an environment's arguments into both of its bodies.
        if name.startswith(r"\end{"):
            copies += 1
        self._expanded_length *= max(copies, 1)
        self._expanded_length += sum(map(len, body))
        if self._expanded_length > MAX_EXPANDED_LENGTH:
            raise ValueError("macros expand to too much LaTeX")
        return macro


# latex2mathml writes \unicode{0x221E} as "&#x0x221E;".
CHARACTER_REFERENCE_PATTERN = re.compile(r"&#x(?:0[xX])?([^;]*);")


def _decode_references(math_element):
    """latex2mathml 3.81.1 puts symbols in the element text as literal references such as
    "&#x0222B;", which its convert() decodes by unescaping the whole serialized formula,
    the author's own < and & included."""
    for element in math_element.iter():
        element.text = CHARACTER_REFERENCE_PATTERN.sub(
            lambda match: ET.fromstring(f"<mi>&#x{match[1]};</mi>").text,
            element.text or "",
        )


# Commands the formula editor writes that latex2mathml 3.81.1 or MathJax 3.2.2 does not know: MathLive
# 0.110.0's default inline shortcuts, empty boxes, and Bold and Accent menu items.
EDITOR_COMMANDS = {
    "arg": r"\operatorname{arg}",
    "bm": r"\boldsymbol ",
    "degree": "°",
    "differentialD": r"\mathrm{d}",
    "doubleprime": "″",
    "exponentialE": r"\mathrm{e}",
    "imaginaryI": r"\mathrm{i}",
    "imaginaryJ": r"\mathrm{j}",
    "overgroup": r"\overbrace ",
    "placeholder": "",
    "undergroup": r"\underbrace ",
}
# TeX ignores whitespace after a command named in letters.
COMMAND_PATTERN = re.compile(r"\\(?:([A-Za-z]+)\s*|(.))", re.S)
# MathLive 0.110.0's Decoration menu writes these; MathJax's bbox extension defines them.
BBOX_PATTERN = re.compile(r"(\\\\)|\\bbox\s*\[[^\]]*\]")
# The two names in MathLive 0.110.0's colour menus that CSS lacks, with the nearest it has.
GREY_PATTERN = re.compile(r"(\\(?:color|textcolor|colorbox)\s*)\{(dark|light)-grey\}")
CSS_GREYS = {"dark": "{dimgrey}", "light": "{lightgrey}"}

# How MathLive 0.110.0 writes characters typed in its text mode.
TEXT_SYMBOLS = {
    "euro": "€",
    "textasciicircum": "^",
    "textasciitilde": "~",
    "textasteriskcentered": "*",
    "textbackslash": "\\",
    "textbraceleft": "{",
    "textbraceright": "}",
    "textbullet": "•",
    "textdagger": "†",
    "textdaggerdbl": "‡",
    "textsterling": "£",
}
TEXT_CHARACTERS = {
    **TEXT_SYMBOLS,
    **{character: character for character in "!#$%&_{}"},
    "lbrack": "[",
    "ldots": "…",
    "rbrack": "]",
}
UNREAD_COMMAND_PATTERN = re.compile(r"\\[A-Za-z]")

FIXED_CHILD_COUNTS = {
    "mfrac": 2,
    "mroot": 2,
    "msub": 2,
    "msup": 2,
    "munder": 2,
    "mover": 2,
    "msubsup": 3,
    "munderover": 3,
}


def replace_commands(latex, replacements):
    return COMMAND_PATTERN.sub(
        lambda match: replacements.get(match[1] or match[2], match[0]), latex
    )


def replace_editor_latex(latex):
    latex = BBOX_PATTERN.sub(lambda match: match[1] or r"\boxed", latex)
    latex = GREY_PATTERN.sub(lambda match: match[1] + CSS_GREYS[match[2]], latex)
    return replace_commands(latex, EDITOR_COMMANDS)


COLOR_COMMAND = r"\\(?:textcolor|colorbox)\s*\{[^{}]*\}"
GROUP_COMMAND = rf"(?:\\text|{COLOR_COMMAND})\s*\{{"
COLOR_SWITCH = r"\\color\{[^{}]*\}"
MACRO_ARGUMENT = r"#[1-9]"
TOKEN_PATTERN = re.compile(
    rf"(?P<command>{GROUP_COMMAND})"
    rf"|{COLOR_SWITCH}"
    rf"|{MACRO_ARGUMENT}"
    rf"|(?P<text>(?:(?!{GROUP_COMMAND}|{COLOR_SWITCH}|{MACRO_ARGUMENT})(?:\\.|[^{{}}$\\]))+)"
    r"|.",
    re.S,
)
# latex2mathml 3.81.1 reads a \colorbox itself only when its content has no special character.
PLAIN_COLORBOX = re.compile(r"\\colorbox\s*\{[^{}]*\}\s*\{[^\\${}\s^_'%]*")
DELIMITER_PATTERN = re.compile(r"\\.|[{}$]", re.S)
# latex2mathml 3.81.1 copies the argument of \color to mathcolor unread.
BACKGROUND_PREFIX = "background:"


def find_closing(latex, start, delimiter):
    depth = 0
    for match in DELIMITER_PATTERN.finditer(latex, start):
        if depth == 0 and match[0] == delimiter:
            return match.start()
        depth += {"{": 1, "}": -1}.get(match[0], 0)
    return None


def _replace_group(command, content, in_text):
    if command.startswith(r"\textcolor"):
        color = command[len(r"\textcolor") : -1].strip()
        return rf"{{\color{color}{{{_replace_color_commands(content, in_text)}}}}}"
    is_uncolored_text = command.startswith(r"\text") and not re.search(
        COLOR_COMMAND, content
    )
    is_plain_colorbox = PLAIN_COLORBOX.fullmatch(command + content)
    if is_plain_colorbox or (is_uncolored_text and not in_text):
        return f"{command}{content}}}"
    text = _replace_color_commands(content, in_text=True)
    if command.startswith(r"\colorbox"):
        color = command[command.index("{") + 1 : command.index("}")].strip()
        return rf"{{\color{{{BACKGROUND_PREFIX}{color}}}{{{text}}}}}"
    return f"{{{text}}}"


def _replace_color_commands(latex, in_text=False):
    """latex2mathml 3.81.1 reads neither ``\\textcolor`` in text nor math or commands in a
    ``\\colorbox``, whose contents are in text mode. MathLive's colour menus write both.
    Its ``\\color`` colours everything up to the end of the group."""
    parts = []
    position = 0
    while position < len(latex):
        token = TOKEN_PATTERN.match(latex, position)
        position = token.end()
        command = token["command"]
        end = None
        if command:
            end = find_closing(latex, position, "}")
        elif in_text and token[0] == "$":
            end = find_closing(latex, position, "$")

        if end is None:
            is_text = in_text and token["text"]
            parts.append(rf"\text{{{token[0]}}}" if is_text else token[0])
            continue
        content = latex[position:end]
        position = end + 1
        parts.append(
            _replace_group(command, content, in_text)
            if command
            else _replace_color_commands(content)
        )
    return "".join(parts)


def _unescape_text(math_element):
    """latex2mathml 3.81.1 copies the contents of ``\\text`` as they are written."""
    for element in math_element.iter("mtext"):
        element.text = replace_commands(element.text, TEXT_CHARACTERS)


def _is_fence_body(element):
    return element.tag == "mtable" or element.get("linethickness") == "0"


def _group_fences(math_element):
    """latex2mathml 3.81.1 writes the fences of a matrix or binomial as siblings of it,
    even where MathML takes a fixed number of children, as in ``\\binom{n}{k}^2``."""
    for parent in math_element.iter():
        count = FIXED_CHILD_COUNTS.get(parent.tag)
        if count is None or len(parent) == count:
            continue
        for body in [child for child in parent if _is_fence_body(child)]:
            start = list(parent).index(body) - 1
            fenced = parent[start : start + 3]
            if [child.tag for child in fenced] != ["mo", body.tag, "mo"]:
                continue
            row = ET.Element("mrow")
            row.extend(fenced)
            parent[start : start + 3] = [row]


def _shows_unread_command(math_element):
    """latex2mathml 3.81.1 writes a command it does not know as an ``<mi>`` holding its
    name, or an ``<mo>`` after ``\\left``, and the author's own text as an ``<mtext>``."""
    return any(
        UNREAD_COMMAND_PATTERN.search(element.text or "")
        for element in math_element.iter()
        if element.tag != "mtext"
    )


# A CSS pt is TeX's bp, 1/72 inch.
TEX_UNITS = {
    "mu": (1 / 18, "em"),
    "bp": (1, "pt"),
    "dd": (1.066, "pt"),
    "cc": (12.792, "pt"),
    "sp": (0.0000152, "pt"),
}
TEX_LENGTH_PATTERN = re.compile(rf"(-?[0-9]+(?:\.[0-9]+)?)({'|'.join(TEX_UNITS)})")


def _schema_length(match):
    scale, unit = TEX_UNITS[match[2]]
    return f"{float(match[1]) * scale:.3f}{unit}"


def _hex_color(color):
    try:
        red, green, blue = ImageColor.getrgb(color.strip())[:3]
    except ValueError:
        return None
    return f"#{red:02x}{green:02x}{blue:02x}"


def _use_schema_units(math_element):
    """latex2mathml 3.81.1 copies colours and lengths from the LaTeX, but the MathML 3
    schema takes only 16 colour names and not every TeX unit. Browsers ignore an unknown
    colour."""
    for element in math_element.iter():
        if element.get("mathcolor", "").startswith(BACKGROUND_PREFIX):
            background = element.attrib.pop("mathcolor")
            element.set("mathbackground", background.removeprefix(BACKGROUND_PREFIX))
        for name in ("mathcolor", "mathbackground"):
            if name in element.attrib:
                color = _hex_color(element.attrib.pop(name))
                if color:
                    element.set(name, color)
        for name in ("width", "linethickness"):
            length = TEX_LENGTH_PATTERN.fullmatch(element.get(name, ""))
            if length:
                element.set(name, _schema_length(length))


def _annotate(math_element, latex):
    latex_annotation_element = Annotation(
        encoding="application/x-tex", children=[latex]
    ).to_element()

    semantics_element = Semantics().to_element()
    for child in math_element:
        math_element.remove(child)
        semantics_element.append(child)
    semantics_element.append(latex_annotation_element)
    math_element.append(semantics_element)


def _latex_to_element(latex, inline):
    latex = _replace_color_commands(replace_editor_latex(latex))
    latex = DECIMAL_UNICODE.sub(_decimal_unicode_to_hex, latex)
    latex = MATHNORMAL.sub(r"\1\\mathit", latex)
    converter = Converter(display="inline" if inline else "block")
    converter.macros = _BoundedMacros(latex)
    math_element = converter.convert_to_element(latex)
    # latex2mathml writes "\&" as a reference, and an alignment "&" it does not read, as
    # in aligned, as it is.
    if any(element.text == "&" for element in math_element.iter("mi")):
        raise ValueError("unread alignment")
    _decode_references(math_element)
    return math_element


def latex_to_mathml(latex, inline=True):
    try:
        math_element = _latex_to_element(latex, inline)
    # latex2mathml's exceptions share no base class, and it also leaks StopIteration,
    # ValueError and RecursionError on malformed input.
    except Exception as e:
        raise MathConversionError(
            f"cannot convert LaTeX {latex} to MathML ({type(e).__name__}: {e})"
        ) from e
    if _shows_unread_command(math_element):
        raise MathConversionError(f"LaTeX {latex} has a command with no MathML")
    _unescape_text(math_element)
    _group_fences(math_element)
    _use_schema_units(math_element)
    _conform_to_mathml_core(math_element)
    _annotate(math_element, latex)
    mathml = ET.tostring(math_element, encoding="unicode")
    if not is_valid_presentation_mathml(mathml):
        raise MathConversionError(f"LaTeX {latex} has no valid MathML")
    return mathml


def latex_source(latex):
    return f"$${latex}$$"


def _render_latex(latex, inline=True):
    try:
        return latex_to_mathml(latex, inline)
    except MathConversionError as e:
        logger.warning("Showing a formula as its source: %s", e)
        return None


def render_math_inline(
    self: RendererProtocol,
    tokens: list[Token],
    idx: int,
    options: OptionsDict,
    env: EnvType,
) -> str:
    """Render inline math to MathML"""
    latex = tokens[idx].content
    return _render_latex(latex) or escapeHtml(latex_source(latex))


def _is_in_blockquote(tokens, idx):
    container = next(
        (token for token in reversed(tokens[:idx]) if token.level < tokens[idx].level),
        None,
    )
    return container is not None and container.type == "blockquote_open"


def render_math_block(
    self: RendererProtocol,
    tokens: list[Token],
    idx: int,
    options: OptionsDict,
    env: EnvType,
) -> str:
    """Render block math to MathML"""
    latex = tokens[idx].content
    mathml = _render_latex(latex, inline=False)
    # The QTI 3.0 schema allows only block elements directly in a <blockquote>.
    if mathml and not _is_in_blockquote(tokens, idx):
        return mathml
    return f"<p>{mathml or escapeHtml(latex_source(latex))}</p>\n"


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
