import pytest
from le_utils.constants import exercises

from contentcuration.utils.assessment.markdown import render_markdown
from contentcuration.utils.assessment.qti.html_to_markdown import html_to_markdown
from contentcuration.utils.assessment.qti.ingest import (
    strip_content_storage_placeholder,
)
from contentcuration.utils.assessment.qti.validation import parse_qti_xml


def _elements(fragment):
    doc = parse_qti_xml("<div>{}</div>".format(fragment).encode("utf-8"))
    return list(doc.getroot())


def _markdown_from_html(html):
    return html_to_markdown(_elements(html))


def test_plain_paragraph():
    assert html_to_markdown(_elements("<p>Hello world</p>")) == "Hello world"


def test_two_paragraphs_join_with_blank_line():
    result = html_to_markdown(_elements("<p>First</p><p>Second</p>"))
    assert result == "First\n\nSecond"


def test_mathml_annotation_becomes_double_dollar_latex():
    fragment = (
        "<p><math><semantics><mrow><mi>x</mi></mrow>"
        '<annotation encoding="application/x-tex">x^2</annotation>'
        "</semantics></math></p>"
    )
    assert "$$x^2$$" in html_to_markdown(_elements(fragment))


def test_image_gets_content_storage_prefix():
    result = html_to_markdown(_elements('<p><img alt="d" src="abc123.png"/></p>'))
    expected = "![d]({})".format(exercises.CONTENT_STORAGE_FORMAT.format("abc123.png"))
    assert expected in result


def test_image_without_a_pixel_size_pair_carries_no_suffix():
    expected = "![d]({})".format(exercises.CONTENT_STORAGE_FORMAT.format("abc123.png"))
    for size in (
        "",
        'width="200"',
        'height="150"',
        'width="50%" height="150"',
        'width="0" height="150"',
    ):
        result = _markdown_from_html(f'<p><img alt="d" src="abc123.png" {size}/></p>')
        assert result == expected, size


def test_interaction_is_dropped_from_prompt():
    fragment = "<p>Fill <qti-text-entry-interaction/> in</p>"
    assert html_to_markdown(_elements(fragment)) == "Fill  in"


def test_empty_input_returns_empty_string():
    assert html_to_markdown(_elements("")) == ""
    assert html_to_markdown(_elements("<p>   </p>")) == ""


def test_headings():
    assert _markdown_from_html("<h1>One</h1>") == "# One"
    assert _markdown_from_html("<h3>Three</h3>") == "### Three"


def test_inline_emphasis_styles():
    assert _markdown_from_html("<p><strong>b</strong></p>") == "**b**"
    assert _markdown_from_html("<p><em>i</em></p>") == "*i*"
    assert (
        _markdown_from_html(
            '<p><span style="text-decoration: line-through">gone</span></p>'
        )
        == "~~gone~~"
    )
    assert _markdown_from_html("<p><code>x = 1</code></p>") == "`x = 1`"


def test_raw_decoration_tags_are_read_as_their_mark():
    # The forward conversion writes a decorated span, but a foreign QTI package is
    # free to send the tag itself, so both spellings are read.
    for tag in ("s", "del", "strike"):
        assert _markdown_from_html(f"<p><{tag}>gone</{tag}></p>") == "~~gone~~"


def test_underlined_span_becomes_a_perseus_underline():
    # ``gfm-like`` has no underline, but Perseus simple-markdown reads __text__ as
    # one, and the derived exercise is rendered by it — so the decoration survives.
    assert (
        _markdown_from_html('<p><span style="text-decoration: underline">a</span></p>')
        == "__a__"
    )


@pytest.mark.parametrize(
    "latex, perseus_latex",
    [
        (r"3\differentialD x", r"3\mathrm{d}x"),
        (
            r"a\slash b\Colon c\questeq d\twoheadrightarrowtail e",
            "a/b∷c≟d⤖e",
        ),
        (r"\bbox[5px,border: 2px solid red]{x}", r"\boxed{x}"),
        (r"\textcolor{light-grey}{x}", r"\textcolor{lightgrey}{x}"),
        (r"\text{50\% \textbraceleft a\!}\!b", r"\text{50\% \{a!}\!b"),
        (
            r"\colorbox{yellow}{and {so}\ldots $a\!b$ Stop\!}\!c",
            r"\colorbox{yellow}{and {so}…$a\!b$ Stop!}\!c",
        ),
        (r"\textbf{Stop\!}\textstyle{a\!b}", r"\textbf{Stop!}\textstyle{a\!b}"),
    ],
)
def test_editor_commands_in_a_formula_become_perseus_latex(latex, perseus_latex):
    span = f'<span data-latex="{latex}"></span>'
    math = (
        '<math display="inline"><semantics><mi>x</mi>'
        f'<annotation encoding="application/x-tex">{latex}</annotation>'
        "</semantics></math>"
    )
    assert (
        _markdown_from_html(f"<p>{span} or {math}</p>")
        == f"$${perseus_latex}$$ or $${perseus_latex}$$"
    )


def test_span_carrying_both_decorations_keeps_both():
    assert (
        _markdown_from_html(
            '<p><span style="text-decoration: underline line-through">a</span></p>'
        )
        == "~~__a__~~"
    )


def test_a_decoration_is_read_whatever_its_casing():
    # A foreign QTI package is under no obligation to write its CSS in lowercase,
    # and CSS does not require it to: both the property and the keyword are
    # case-insensitive.
    assert (
        _markdown_from_html(
            '<p><span style="TEXT-DECORATION: LINE-THROUGH">a</span></p>'
        )
        == "~~a~~"
    )
    assert (
        _markdown_from_html('<p><span style="Text-Decoration: Underline">a</span></p>')
        == "__a__"
    )


def test_span_without_a_markdown_equivalent_unwraps():
    # Neither flavour can express a colour, so the text survives and the style does
    # not — the same as any other span the forward conversion never writes.
    assert _markdown_from_html('<p><span style="color: red">a</span></p>') == "a"


def test_alignment_is_dropped():
    # Perseus markdown cannot express an alignment either, and a block renderer
    # reads an element's content, never its attributes.
    assert _markdown_from_html('<p style="text-align: right">a</p>') == "a"


def test_link():
    result = _markdown_from_html('<p><a href="https://example.com">text</a></p>')
    assert result == "[text](https://example.com)"


def test_unordered_list_with_nesting():
    html = "<ul><li>one<ul><li>a</li><li>b</li></ul></li><li>two</li></ul>"
    assert _markdown_from_html(html) == "- one\n  - a\n  - b\n- two"


def test_ordered_list():
    html = "<ol><li>first</li><li>second</li></ol>"
    assert _markdown_from_html(html) == "1. first\n2. second"


def test_source_whitespace_does_not_make_a_code_block():
    html = (
        "<ul>\n    <li>\n        <p>a</p>\n        <p>Solve</p>\n    </li>\n</ul>"
        "<div>    <p>one</p>     <p>two\n      three</p></div>"
    )
    markdown = _markdown_from_html(html)
    assert "Solve" in markdown and "two\nthree" in markdown
    assert "<code>" not in render_markdown(markdown)


def test_later_paragraphs_stay_in_their_list_item():
    html = (
        '<ul><li><p><span data-latex="d=4"/></p><p><span data-latex="e=5"/></p>'
        "<ul><li>nested</li></ul></li><li><p>two</p></li></ul>"
        "<ol><li><p>first</p><p>more</p></li></ol>"
    )
    assert _markdown_from_html(html) == (
        "- $$d=4$$\n\n  $$e=5$$\n  - nested\n- two\n\n1. first\n\n   more"
    )


def test_blockquote():
    assert _markdown_from_html("<blockquote><p>quoted</p></blockquote>") == "> quoted"


def test_fenced_code_block_with_language():
    html = '<pre><code class="language-python">x = 1\n</code></pre>'
    assert _markdown_from_html(html) == "```python\nx = 1\n```"


def test_preformatted_text_without_a_code_element():
    assert _markdown_from_html("<pre>a\n  b</pre>") == "```\na\n  b\n```"


FORMULA = '<span data-latex="x^2"></span>'


@pytest.mark.parametrize(
    "html,expected",
    [
        (f"<p>k <code>a {FORMULA} b</code></p>", "k a $$x^2$$ b"),
        (f"<pre><code>a {FORMULA} b</code></pre>", "a $$x^2$$ b"),
        (f"<pre>a {FORMULA} b</pre>", "a $$x^2$$ b"),
        (
            f"<table><caption>a {FORMULA} b</caption>"
            f"<tr><td>{FORMULA}</td></tr></table>",
            "a $$x^2$$ b\n\n| $$x^2$$ |\n| --- |",
        ),
    ],
)
def test_formula_in_code_or_a_table_is_kept(html, expected):
    assert _markdown_from_html(html) == expected


@pytest.mark.parametrize(
    "text,expected",
    [
        ("A pen costs $5. Solve ", r"A pen costs \$5. Solve "),
        ("US$", r"US\$"),
        ("a \\", r"a \\"),
        ("a ` b", r"a \` b"),
        (r"$$\cancel{x}$$ or $5, ", r"$$\cancel{x}$$ or \$5, "),
    ],
)
def test_text_before_a_formula_does_not_break_it(text, expected):
    html = f"<p>{text}{FORMULA}</p>"
    assert _markdown_from_html(html) == f"{expected}$$x^2$$"


def test_horizontal_rule():
    assert _markdown_from_html("<p>a</p><hr/><p>b</p>") == "a\n\n---\n\nb"


def test_table():
    html = (
        "<table><thead><tr><th>A</th><th>B</th></tr></thead>"
        "<tbody><tr><td>1</td><td>2</td></tr></tbody></table>"
    )
    assert _markdown_from_html(html) == "| A | B |\n| --- | --- |\n| 1 | 2 |"


# A single canonical chunk exercising the full range of ``gfm-like`` formatting
# (plus ``$$…$$`` math and an image) that ``render_markdown`` accepts. The image
# carries the Perseus content-storage placeholder, exercising the one asymmetric
# transform: the forward ingest path strips the placeholder before building QTI
# HTML, and the img rule re-adds it on the way back.
CANONICAL_MARKDOWN = "\n\n".join(
    [
        "# Heading level 1",
        "## Heading level 2",
        (
            "A paragraph with **bold**, *italic*, ~~strikethrough~~, __underline__, "
            "`inline code`, a [link](https://example.com), and math $$x^2 + y^2$$ "
            "inline."
        ),
        "![alt text]({})".format(exercises.CONTENT_STORAGE_FORMAT.format("abc123.png")),
        "![sized]({} =200x150)".format(
            exercises.CONTENT_STORAGE_FORMAT.format("abc123.png")
        ),
        "> A blockquote paragraph.",
        "- First bullet\n- Second bullet\n  - Nested bullet\n- Third bullet",
        "1. First numbered\n2. Second numbered",
        "```python\nx = 1\ny = 2\n```",
        "| Column A | Column B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |",
        "First line  \nsecond line after a hard break.",
        "---",
        "$$a^2 + b^2 = c^2$$",
        r"$$x+1\ $$",
    ]
)


def test_block_math_separates_from_following_block():
    """Display math is a top-level ``<math display="block">`` sibling in the
    forward HTML; it must keep the blank line before the next block rather than
    gluing the following paragraph onto the math line."""
    md = "Given the equation:\n\n$$E = mc^2$$\n\nExplain what it means."
    assert _markdown_from_html(render_markdown(md)) == md


def test_round_trips_losslessly_with_render_markdown():
    """markdown -> HTML -> markdown is identity through the real forward path.

    The forward transform mirrors the ingest pipeline: strip the content-storage
    placeholder (``ingest.py``) before ``render_markdown`` builds the QTI HTML,
    which is why images round-trip losslessly in production.
    """
    html = render_markdown(strip_content_storage_placeholder(CANONICAL_MARKDOWN))
    assert _markdown_from_html(html) == CANONICAL_MARKDOWN
