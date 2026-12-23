"""Reverse of ``render_markdown``: QTI flow-content (HTML5/MathML) → Perseus markdown.

``render_markdown`` (``markdown.py``) renders ``gfm-like`` markdown (CommonMark +
tables + strikethrough, ``linkify`` disabled) plus ``$$…$$`` math to HTML. This
module is its inverse over that same flavour: given the HTML5/MathML flow content
found in a native QTI item, it reconstructs the Perseus markdown it came from.

The two utilities are designed to round-trip: for markdown that is valid for this
flavour, ``html_to_markdown(parse(render_markdown(md)))`` reproduces ``md``. The
deliberate exceptions are images — a QTI ``raw_data`` ``<img>`` carries a bare
``<checksum>.<ext>`` ``src``, which is re-prefixed with the Perseus content-storage
placeholder here (see ``test_html_to_markdown`` for the round-trip coverage) — the
formula editor's own commands, which come back as their plain LaTeX equivalents, and
a lone ``$``, a backslash or a backtick in text, which comes back escaped.

Both decorations round-trip through their span: ``~~…~~`` and ``__…__``, the
latter written by ``underline_as_style_plugin`` and read back here, since Perseus
simple-markdown — which renders the derived exercise — treats ``__text__`` as
``<u>``.

This module has no knowledge of QTI items — it operates on a sequence of sibling
lxml elements.
"""
import re
from typing import Iterable

from le_utils.constants import exercises
from lxml import etree

from contentcuration.utils.assessment.markdown import find_closing
from contentcuration.utils.assessment.markdown import LATEX_ATTRIBUTE
from contentcuration.utils.assessment.markdown import latex_source
from contentcuration.utils.assessment.markdown import replace_commands
from contentcuration.utils.assessment.markdown import replace_editor_latex
from contentcuration.utils.assessment.markdown import STRIKETHROUGH_DECORATION
from contentcuration.utils.assessment.markdown import TEXT_SYMBOLS
from contentcuration.utils.assessment.markdown import UNDERLINE_DECORATION
from contentcuration.utils.assessment.qti.media import img_pixel_size

CONTENT_STORAGE_PREFIX = exercises.CONTENT_STORAGE_FORMAT.format("")

# latex2mathml 3.81.1 converts the first four commands, writing ``\Colon`` and
# ``\questeq`` as operators but their characters as identifiers, which lose the
# operator spacing. KaTeX 0.16.47 and MathJax 3.2.2 know the characters only. The last
# five are special in TeX text, and MathJax lacks their commands.
PERSEUS_COMMANDS = {
    "Colon": "∷",
    "questeq": "≟",
    "slash": "/",
    "twoheadrightarrowtail": "⤖",
    **TEXT_SYMBOLS,
    "textasciicircum": "ˆ",
    "textasciitilde": "∼",
    "textbackslash": "∖",
    "textbraceleft": r"\{",
    "textbraceright": r"\}",
}

# MathLive 0.110.0 writes a typed "!" as ``\!``, TeX's negative space, and "…" as
# ``\ldots``, which MathJax 3.2.2 takes only in math mode.
PERSEUS_TEXT_COMMANDS = {"!": "!", "ldots": "…"}
# The contents of a ``\colorbox`` are in text mode too.
TEXT_COMMAND = (
    r"\\(?:colorbox\s*\{[^{}]*\}|text(?:bf|it|md|normal|rm|sc|sf|sl|tt|up)?)\s*\{"
)
MODE_SWITCH_PATTERN = re.compile(
    rf"(?P<text>{TEXT_COMMAND})|\\(?:[A-Za-z]+\s*|.)|\$", re.S
)

SOURCE_OR_SPECIAL_PATTERN = re.compile(r"(\$\$.+?\$\$)|[\\$`]", re.S)


def _localname(el):
    return etree.QName(el).localname


def _element_children(el):
    """Child elements only — skips comments/processing instructions and text."""
    return [child for child in el if isinstance(child.tag, str)]


def _render_text(text):
    """HTML collapses whitespace that markdown reads as an indent or a hard break.
    Perseus starts a formula at a lone ``$``, and a backslash or backtick before a
    formula can hide it."""
    collapsed = re.sub(r"[ \t]*(\n)[ \t]*|[ \t]+", lambda m: m[1] or " ", text or "")
    return SOURCE_OR_SPECIAL_PATTERN.sub(lambda m: m[1] or "\\" + m[0], collapsed)


def _render_inline(el):
    """Render an element's inline content: its text, children, and each child's tail."""
    parts = [_render_text(el.text)]
    for child in el:
        parts.append(_render_element(child))
        parts.append(_render_text(child.tail))
    return "".join(parts)


class MathWithoutLatexError(ValueError):
    pass


def _replace_text_commands(latex, in_text=False):
    replacements = PERSEUS_TEXT_COMMANDS if in_text else {}
    parts = []
    position = 0
    while match := MODE_SWITCH_PATTERN.search(latex, position):
        parts.append(latex[position : match.start()])
        position = match.end()
        closing = None
        if match["text"]:
            closing = "}"
        elif in_text and match[0] == "$":
            closing = "$"
        end = closing and find_closing(latex, position, closing)
        if end is None:
            parts.append(replace_commands(match[0], replacements))
            continue
        content = _replace_text_commands(latex[position:end], in_text=closing == "}")
        parts += [match[0], content, closing]
        position = end + 1
    parts.append(latex[position:])
    return "".join(parts)


def _render_latex(latex):
    latex = replace_commands(replace_editor_latex(latex), PERSEUS_COMMANDS)
    return latex_source(_replace_text_commands(latex))


def _render_math(el):
    latex = el.findtext('.//{*}annotation[@encoding="application/x-tex"]', "")
    if not latex.strip():
        raise MathWithoutLatexError
    # ``render_markdown`` emits display math as a top-level ``<math
    # display="block">`` sibling (not wrapped in a paragraph), so it must carry
    # its own trailing block separator like the other block renderers; otherwise
    # the following block is glued onto the math line. Inline math
    # (``display="inline"``) stays inline within its paragraph.
    suffix = "\n\n" if el.get("display") == "block" else ""
    return _render_latex(latex) + suffix


def _render_img(el):
    src = el.get("src", "")
    if not src:
        return ""
    size = img_pixel_size(el.get("width"), el.get("height"))
    suffix = " ={}x{}".format(*size) if size else ""
    return "![{}]({}{}{})".format(
        el.get("alt", ""), CONTENT_STORAGE_PREFIX, src, suffix
    )


def _text_decorations(el):
    """The decoration keywords an element's style sets, whichever property carries them.

    Matched case-insensitively. A span written by ``convert.py`` is already
    lowercased, but a foreign QTI package is under no obligation to be, and CSS
    does not require it: both the property and the keyword are case-insensitive.
    """
    decorations = set()
    for declaration in el.get("style", "").split(";"):
        prop, _, values = declaration.partition(":")
        if prop.strip().lower().startswith("text-decoration"):
            decorations.update(value.lower() for value in values.split())
    return decorations


def _render_span(el):
    """A decorated span is how a strikethrough and an underline are carried.

    ``render_markdown`` writes the first; the editor writes either, since the QTI
    HTML profile has no ``<s>`` and no ``<u>``. The editor also writes a formula as
    an empty span carrying its LaTeX. Any other span unwraps, keeping its content:
    whatever a foreign QTI package styles a span with has nothing in Perseus
    markdown to say it.
    """
    latex = el.get(LATEX_ATTRIBUTE)
    if latex is not None:
        return _render_latex(latex)
    decorations = _text_decorations(el)
    rendered = _render_inline(el)
    if UNDERLINE_DECORATION in decorations:
        rendered = "__{}__".format(rendered)
    if STRIKETHROUGH_DECORATION in decorations:
        rendered = "~~{}~~".format(rendered)
    return rendered


def _render_heading(el):
    level = int(_localname(el)[1])
    return "{} {}\n\n".format("#" * level, _render_inline(el).strip())


def _render_code(el):
    if _element_children(el):
        return _render_inline(el)
    return "`{}`".format(el.text or "")


def _render_code_block(el):
    """``<pre><code class="language-x">…</code></pre>`` → a fenced code block, or a
    paragraph when it holds more than text."""
    children = _element_children(el)
    own_text = "".join(el.xpath("text()"))
    code = el
    if [_localname(c) for c in children] == ["code"] and not own_text.strip():
        code = children[0]
    if _element_children(code):
        return "{}\n\n".format(_render_inline(el))
    language = ""
    text = code.text or ""
    css_class = code.get("class", "")
    if css_class.startswith("language-"):
        language = css_class[len("language-") :]
    if not text.endswith("\n"):
        text += "\n"
    return "```{}\n{}```\n\n".format(language, text)


def _render_blockquote(el):
    inner = "".join(_render_element(child) for child in _element_children(el)).strip()
    lines = [("> " + line) if line else ">" for line in inner.split("\n")]
    return "\n".join(lines) + "\n\n"


def _list_lines(el):
    """Flatten a ``<ul>``/``<ol>`` into markdown lines, indenting nested lists."""
    ordered = _localname(el) == "ol"
    lines = []
    items = (c for c in _element_children(el) if _localname(c) == "li")
    for index, li in enumerate(items, start=1):
        marker = "{}. ".format(index) if ordered else "- "
        # Split the item's own inline content from any nested lists it contains.
        inline_parts = [_render_text(li.text)]
        nested_lists = []
        for child in li:
            if _localname(child) in ("ul", "ol"):
                nested_lists.append(child)
            elif isinstance(child.tag, str):
                inline_parts.append(_render_element(child))
            inline_parts.append(_render_text(child.tail))
        indent = " " * len(marker)
        first, *rest = "".join(inline_parts).strip().split("\n")
        lines.append(marker + first)
        lines.extend(indent + line if line else "" for line in rest)
        for nested_list in nested_lists:
            lines.extend(indent + line for line in _list_lines(nested_list))
    return lines


def _render_list(el):
    return "\n".join(_list_lines(el)) + "\n\n"


def _render_table(el):
    caption = "".join(
        "{}\n\n".format(_render_inline(child).strip())
        for child in _element_children(el)
        if _localname(child) == "caption"
    )
    rows = [
        [
            _render_inline(cell).strip()
            for cell in _element_children(tr)
            if _localname(cell) in ("th", "td")
        ]
        for tr in el.xpath("*[local-name()='tr'] | */*[local-name()='tr']")
    ]
    if not rows:
        return caption
    width = max(len(row) for row in rows)
    padded = [row + [""] * (width - len(row)) for row in rows]
    out = ["| " + " | ".join(padded[0]) + " |"]
    out.append("| " + " | ".join(["---"] * width) + " |")
    for row in padded[1:]:
        out.append("| " + " | ".join(row) + " |")
    return caption + "\n".join(out) + "\n\n"


# localname -> (prefix, suffix) for inline elements that wrap their content.
_INLINE_WRAPPERS = {
    "strong": ("**", "**"),
    "b": ("**", "**"),
    "em": ("*", "*"),
    "i": ("*", "*"),
    "s": ("~~", "~~"),
    "del": ("~~", "~~"),
    "strike": ("~~", "~~"),
}

# localname -> handler(el) -> markdown, for elements with dedicated rendering.
# ``render_markdown`` emits a hard break as ``<br />\n``; the trailing newline
# lives in the element's tail, so two spaces here reconstruct the break.
_ELEMENT_RENDERERS = {
    "math": _render_math,
    "img": _render_img,
    "a": lambda el: "[{}]({})".format(_render_inline(el), el.get("href", "")),
    "code": _render_code,
    "br": lambda el: "  ",
    "hr": lambda el: "---\n\n",
    "pre": _render_code_block,
    "blockquote": _render_blockquote,
    "ul": _render_list,
    "ol": _render_list,
    "table": _render_table,
    "span": _render_span,
    "p": lambda el: "{}\n\n".format(_render_inline(el)),
    "div": lambda el: "{}\n\n".format(_render_inline(el)),
    **{"h{}".format(level): _render_heading for level in range(1, 7)},
}


def _render_element(el):
    if not isinstance(el.tag, str):
        # Comment / processing instruction — nothing to render.
        return ""

    localname = _localname(el)

    if localname.endswith("-interaction"):
        return ""
    if localname in _INLINE_WRAPPERS:
        prefix, suffix = _INLINE_WRAPPERS[localname]
        return "{}{}{}".format(prefix, _render_inline(el), suffix)
    renderer = _ELEMENT_RENDERERS.get(localname)
    if renderer is not None:
        return renderer(el)
    # Unknown element (e.g. inline HTML passthrough): unwrap, keeping its content.
    return _render_inline(el)


def html_to_markdown(elements: Iterable[etree._Element]) -> str:
    return "".join(_render_element(el) for el in elements).strip()
