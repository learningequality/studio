import html
import unittest

from contentcuration.utils.assessment.markdown import latex_to_mathml
from contentcuration.utils.assessment.markdown import MathConversionError
from contentcuration.utils.assessment.markdown import render_markdown
from contentcuration.utils.assessment.qti import ElementTreeBase


class TexMathTestMixin:
    """Mixin providing test methods for TexMath plugin tests"""

    def _assert_conversion(self, markdown_text: str, expected: str):
        """Override in subclasses to define assertion behavior"""
        raise NotImplementedError("Subclasses must implement _assert_conversion")

    def test_markdown_with_inline_math(self):
        """Test conversion of markdown with inline math to HTML + MathML"""

        markdown_text = (
            "What is the answer to this *question*? $$x\cdot y=z^2$$"  # noqa W605
        )
        expected = (
            "<p>What is the answer to this <em>question</em>? "
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="inline">'
            "<semantics><mrow><mi>x</mi><mo>·</mo><mi>y</mi><mo>=</mo><msup><mi>z</mi><mn>2</mn></msup></mrow>"
            '<annotation encoding="application/x-tex">x\cdot y=z^2</annotation></semantics>'  # noqa W605
            "</math></p>\n"
        )

        self._assert_conversion(markdown_text, expected)

    def test_block_math(self):
        """Test conversion of block math"""

        markdown_text = (
            "Here's an equation:\n\n$$E = mc^2$$\n\nThat's Einstein's formula."
        )
        expected = (
            "<p>Here's an equation:</p>\n"
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            "<semantics><mrow><mi>E</mi><mo>=</mo><mi>m</mi><msup><mi>c</mi><mn>2</mn></msup></mrow>"
            '<annotation encoding="application/x-tex">E = mc^2</annotation></semantics>'
            "</math>"
            "<p>That's Einstein's formula.</p>\n"
        )

        self._assert_conversion(markdown_text, expected)

    def test_multiline_block_math(self):
        """
        Ensure a $$ … $$ block spanning multiple lines is converted to MathML
        and the literal $$ delimiters are removed. This currently fails with
        the buggy BLOCK_PATTERN because it stops after the first '$'.
        """
        markdown_text = (
            "$$\n"
            "\\begin{aligned}\n"
            "a = b + c \\\\\n"
            "$5 = d + e\n"
            "\\end{aligned}\n"
            "$$"
        )
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            "<semantics><mrow><mrow><mi>a</mi><mo>=</mo><mi>b</mi><mo>+</mo><mi>c</mi>"
            '<mspace linebreak="newline" /><mi>$</mi><mn>5</mn><mo>=</mo><mi>d</mi><mo>+</mo><mi>e</mi></mrow></mrow>'
            '<annotation encoding="application/x-tex">\n\\begin{aligned}\na = b + c \\\\\n$5 = d + e\n\\end{aligned}\n</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_inline_math_with_dollar_inside(self):
        """
        Ensure a $$ … $$ inline that contains an internal '$' (e.g. inside
        \\text{}) is parsed correctly. With the old BLOCK_PATTERN the first '$'
        prematurely terminates the match so the delimiters remain.
        """
        markdown_text = "Test this $$\\text{Cost = 1.00 $USD$}$$"
        expected = (
            "<p>Test this "
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="inline">'
            "<semantics><mrow><mtext>Cost = 1.00 $USD$</mtext></mrow>"
            '<annotation encoding="application/x-tex">\\text{Cost = 1.00 $USD$}</annotation></semantics>'
            "</math></p>\n"
        )

        self._assert_conversion(markdown_text, expected)

    def test_text_with_markup_characters(self):
        markdown_text = "$$\\text{a<b}+\\text{c&d}+\\text{e &lt; f}$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            "<semantics><mrow><mtext>a&lt;b</mtext><mo>+</mo>"
            "<mtext>c&amp;d</mtext><mo>+</mo>"
            "<mtext>e &amp;lt; f</mtext></mrow>"
            '<annotation encoding="application/x-tex">'
            "\\text{a&lt;b}+\\text{c&amp;d}+\\text{e &amp;lt; f}"
            "</annotation></semantics>"
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_multiple_math_expressions(self):
        """Test multiple math expressions in one document"""

        markdown_text = "First: $$a + b$$, then $$c \\times d$$, finally $$e^f$$."
        expected = (
            "<p>First: "
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="inline"><semantics><mrow><mi>a</mi><mo>+</mo><mi>b</mi></mrow>'
            '<annotation encoding="application/x-tex">a + b</annotation></semantics></math>'
            ", then "
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="inline"><semantics><mrow><mi>c</mi><mo>×</mo><mi>d</mi></mrow>'
            '<annotation encoding="application/x-tex">c \\times d</annotation></semantics></math>'
            ", finally "
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="inline"><semantics><mrow><msup><mi>e</mi><mi>f</mi></msup></mrow>'
            '<annotation encoding="application/x-tex">e^f</annotation></semantics></math>'
            ".</p>\n"
        )

        self._assert_conversion(markdown_text, expected)

    def test_mixed_inline_and_block(self):
        """Test document with both inline and block math"""

        markdown_text = (
            "This is inline math: $$a = b$$\n\n"
            "And this is block math:\n\n"
            "$$\\sum_{i=1}^{n} x_i = y$$\n\n"
            "Back to text with more inline: $$z^2$$"
        )
        expected = (
            "<p>This is inline math: "
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="inline"><semantics><mrow><mi>a</mi><mo>=</mo><mi>b</mi></mrow>'
            '<annotation encoding="application/x-tex">a = b</annotation></semantics></math>'
            "</p>\n"
            "<p>And this is block math:</p>\n"
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            "<semantics><mrow><munderover><mo>∑</mo><mrow><mi>i</mi><mo>=</mo><mn>1</mn></mrow><mrow>"
            "<mi>n</mi></mrow></munderover><msub><mi>x</mi><mi>i</mi></msub><mo>=</mo><mi>y</mi></mrow>"
            '<annotation encoding="application/x-tex">\sum_{i=1}^{n} x_i = y</annotation></semantics>'  # noqa W605
            "</math>"
            "<p>Back to text with more inline: "
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="inline"><semantics><mrow><msup><mi>z</mi><mn>2</mn></msup></mrow>'
            '<annotation encoding="application/x-tex">z^2</annotation></semantics></math>'
            "</p>\n"
        )

        self._assert_conversion(markdown_text, expected)

    def test_block_sum_uses_munderover(self):
        """Block-mode \\sum with sub+superscript must use <munderover>, not <msubsup>"""

        markdown_text = "$$\\sum_{i=1}^{n} x_i$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            "<semantics><mrow><munderover><mo>∑</mo><mrow><mi>i</mi><mo>=</mo><mn>1</mn></mrow><mrow>"
            "<mi>n</mi></mrow></munderover><msub><mi>x</mi><mi>i</mi></msub></mrow>"
            '<annotation encoding="application/x-tex">\\sum_{i=1}^{n} x_i</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_inline_sum_uses_msubsup(self):
        """Inline-mode \\sum with sub+superscript must use <msubsup>, not <munderover>"""

        markdown_text = "The sum $$\\sum_{i=1}^{n} x_i$$ is finite."
        expected = (
            "<p>The sum "
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="inline">'
            "<semantics><mrow><msubsup><mo>∑</mo><mrow><mi>i</mi><mo>=</mo><mn>1</mn></mrow><mrow>"
            "<mi>n</mi></mrow></msubsup><msub><mi>x</mi><mi>i</mi></msub></mrow>"
            '<annotation encoding="application/x-tex">\\sum_{i=1}^{n} x_i</annotation></semantics></math>'
            " is finite.</p>\n"
        )

        self._assert_conversion(markdown_text, expected)

    def test_block_prod_uses_munderover(self):
        """Block-mode \\prod with sub+superscript must use <munderover>"""

        markdown_text = "$$\\prod_{k=0}^{n} a_k$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            "<semantics><mrow><munderover><mo>∏</mo><mrow><mi>k</mi><mo>=</mo><mn>0</mn></mrow><mrow>"
            "<mi>n</mi></mrow></munderover><msub><mi>a</mi><mi>k</mi></msub></mrow>"
            '<annotation encoding="application/x-tex">\\prod_{k=0}^{n} a_k</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_block_int_unaffected(self):
        """Block-mode \\int should still use <msubsup> (not affected by munderover fix)"""

        markdown_text = "$$\\int_{a}^{b} f(x) dx$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            "<semantics><mrow><msubsup><mo>∫</mo><mrow><mi>a</mi></mrow><mrow>"
            '<mi>b</mi></mrow></msubsup><mi>f</mi><mo stretchy="false">(</mo><mi>x</mi><mo stretchy="false">)</mo><mi>d</mi><mi>x</mi></mrow>'
            '<annotation encoding="application/x-tex">\\int_{a}^{b} f(x) dx</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_no_math_content(self):
        """Test that regular markdown without math still works"""

        markdown_text = "This is just *regular* markdown with **bold** text."
        expected = "<p>This is just <em>regular</em> markdown with <strong>bold</strong> text.</p>\n"

        self._assert_conversion(markdown_text, expected)

    def test_simple_inline_math(self):
        """Test simple inline math expression"""

        markdown_text = "The variable $$x$$ is unknown."
        expected = (
            "<p>The variable "
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="inline"><semantics><mrow><mi>x</mi></mrow>'
            '<annotation encoding="application/x-tex">x</annotation></semantics></math>'
            " is unknown.</p>\n"
        )

        self._assert_conversion(markdown_text, expected)

    def test_simple_block_math(self):
        """Test simple block math expression"""

        markdown_text = "$$y = mx + b$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            "<semantics><mrow><mi>y</mi><mo>=</mo><mi>m</mi><mi>x</mi><mo>+</mo><mi>b</mi></mrow>"
            '<annotation encoding="application/x-tex">y = mx + b</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_line_starting_and_ending_with_math_is_inline(self):
        markdown_text = "$$a$$ and $$b$$"
        expected = (
            "<p>"
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="inline"><semantics><mrow><mi>a</mi></mrow>'
            '<annotation encoding="application/x-tex">a</annotation></semantics></math>'
            " and "
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="inline"><semantics><mrow><mi>b</mi></mrow>'
            '<annotation encoding="application/x-tex">b</annotation></semantics></math>'
            "</p>\n"
        )

        self._assert_conversion(markdown_text, expected)

    def test_mo_accented(self):
        """Regression test for missed experimental property on mo tags"""

        markdown_text = "$$a_b+\\overrightarrow{abc}+\\overleftarrow{abc}\\div\\surd\\overline{abc}$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            "<semantics><mrow><msub><mi>a</mi><mi>b</mi></msub><mo>+</mo><mover><mrow><mi>a</mi><mi>b</mi><mi>c</mi></mrow><mo>→</mo></mover><mo>+</mo>"
            '<mover><mrow><mi>a</mi><mi>b</mi><mi>c</mi></mrow><mo>←</mo></mover><mo>÷</mo><mo stretchy="false">√</mo><mover><mrow><mi>a</mi><mi>b</mi>'
            '<mi>c</mi></mrow><mo accent="true">―</mo></mover></mrow>'
            '<annotation encoding="application/x-tex">a_b+\\overrightarrow{abc}+\\overleftarrow{abc}\\div\\surd\\overline{abc}</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_menclose_becomes_mrow(self):
        markdown_text = "$$\\boxed{3}$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            "<semantics><mrow><mrow><mrow><mn>3</mn></mrow></mrow></mrow>"
            '<annotation encoding="application/x-tex">\\boxed{3}</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_strike_menclose_becomes_line_through_mrow(self):
        markdown_text = "$$\\frac{6}{\\cancel{3}}\\sout{x}$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            "<semantics><mrow><mfrac><mrow><mn>6</mn></mrow>"
            '<mrow><mrow style="text-decoration: line-through;"><mrow><mn>3</mn></mrow></mrow></mrow></mfrac>'
            '<mrow style="text-decoration: line-through;"><mrow><mi>x</mi></mrow></mrow></mrow>'
            '<annotation encoding="application/x-tex">\\frac{6}{\\cancel{3}}\\sout{x}</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_mathvariant_becomes_math_alphanumeric_symbol(self):
        markdown_text = "$$\\bm{x}\\mathit{y}$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            "<semantics><mrow><mrow><mi>𝒙</mi></mrow><mi>𝑦</mi></mrow>"
            '<annotation encoding="application/x-tex">\\bm{x}\\mathit{y}</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_mathvariant_styles_greek_symbol_variants(self):
        markdown_text = "$$\\bm{\\phi}\\mathbf{\\vartheta}\\boldsymbol{\\epsilon}$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            "<semantics><mrow><mrow><mi>𝝓</mi></mrow><mrow><mi>𝛝</mi></mrow>"
            "<mrow><mi>𝝐</mi></mrow></mrow>"
            '<annotation encoding="application/x-tex">\\bm{\\phi}\\mathbf{\\vartheta}\\boldsymbol{\\epsilon}</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_sans_serif_greek_does_not_become_bold(self):
        markdown_text = "$$\\mathsf{\\alpha}$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            "<semantics><mrow><mrow><mi>α</mi></mrow></mrow>"
            '<annotation encoding="application/x-tex">\\mathsf{\\alpha}</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_href_keeps_its_text(self):
        markdown_text = "$$\\href{https://example.com}{x}$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            "<semantics><mrow><mrow><mrow><mi>x</mi></mrow></mrow></mrow>"
            '<annotation encoding="application/x-tex">\\href{https://example.com}{x}</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_macro_repeating_its_argument_is_expanded(self):
        markdown_text = "$$\\newcommand{\\s}[1]{#1#1}\\s{\\s{x}}$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            "<semantics><mrow><mi>x</mi><mi>x</mi><mi>x</mi><mi>x</mi></mrow>"
            '<annotation encoding="application/x-tex">\\newcommand{\\s}[1]{#1#1}\\s{\\s{x}}</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_mathvariant_becomes_letterlike_symbol(self):
        markdown_text = "$$\\Bbb{R}$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            "<semantics><mrow><mrow><mi>ℝ</mi></mrow></mrow>"
            '<annotation encoding="application/x-tex">\\Bbb{R}</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_token_wrapping_mrow_becomes_mrow(self):
        markdown_text = "$$x \\mathord{\\times} y$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            "<semantics><mrow><mi>x</mi><mrow><mrow>"
            '<mo lspace="0em" rspace="0em">×</mo>'
            "</mrow></mrow><mi>y</mi></mrow>"
            '<annotation encoding="application/x-tex">x \\mathord{\\times} y</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_tex_class_spacing_moves_to_inner_operator(self):
        markdown_text = "$$a\\mathbin{-}b$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            "<semantics><mrow><mi>a</mi><mrow><mrow>"
            '<mo lspace="0.22em" rspace="0.22em">−</mo>'
            "</mrow></mrow><mi>b</mi></mrow>"
            '<annotation encoding="application/x-tex">a\\mathbin{-}b</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_tex_class_spacing_becomes_mspace_without_inner_operator(self):
        markdown_text = "$$a\\mathbin{x}b$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            '<semantics><mrow><mi>a</mi><mrow><mspace width="0.22em" />'
            '<mrow><mi>x</mi></mrow><mspace width="0.22em" /></mrow><mi>b</mi></mrow>'
            '<annotation encoding="application/x-tex">a\\mathbin{x}b</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_mathvariant_normal_is_kept_on_mi(self):
        markdown_text = "$$\\mathrm{kg}$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            '<semantics><mrow><mrow><mi mathvariant="normal">k</mi>'
            '<mi mathvariant="normal">g</mi></mrow></mrow>'
            '<annotation encoding="application/x-tex">\\mathrm{kg}</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_italic_small_h_becomes_planck_constant(self):
        markdown_text = "$$\\mathit{h}$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            "<semantics><mrow><mrow><mi>ℎ</mi></mrow></mrow>"
            '<annotation encoding="application/x-tex">\\mathit{h}</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_styled_text_keeps_its_letters(self):
        markdown_text = "$$\\textbf{bold}\\emph{word}\\mathbf{\\text{ab}}$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            "<semantics><mrow><mtext>bold</mtext><mtext>word</mtext>"
            "<mrow><mtext>ab</mtext></mrow></mrow>"
            '<annotation encoding="application/x-tex">\\textbf{bold}\\emph{word}\\mathbf{\\text{ab}}</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_mathnormal_becomes_italic(self):
        markdown_text = "$$\\mathnormal{a}+\\mathnormal b\\\\\\mathnormal{c}$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            "<semantics><mrow><mi>𝑎</mi><mo>+</mo><mi>𝑏</mi>"
            '<mspace linebreak="newline" /><mi>𝑐</mi></mrow>'
            '<annotation encoding="application/x-tex">\\mathnormal{a}+\\mathnormal b\\\\\\mathnormal{c}</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_escaped_backslash_before_mathnormal_is_not_a_command(self):
        markdown_text = "$$\\\\mathnormal$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            '<semantics><mrow><mspace linebreak="newline" />'
            + "".join(f"<mi>{letter}</mi>" for letter in "mathnormal")
            + '</mrow><annotation encoding="application/x-tex">\\\\mathnormal</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_border_color_is_dropped(self):
        markdown_text = "$$\\fcolorbox{red}{white}{3}$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            '<semantics><mrow><mpadded mathbackground="#ffffff"><mtext>3</mtext></mpadded></mrow>'
            '<annotation encoding="application/x-tex">\\fcolorbox{red}{white}{3}</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_hex_prefixed_unicode_becomes_character(self):
        markdown_text = "$$\\unicode{0x221E}$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            "<semantics><mrow><mi>∞</mi></mrow>"
            '<annotation encoding="application/x-tex">\\unicode{0x221E}</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_decimal_unicode_becomes_character(self):
        markdown_text = "$$\\unicode{8734}$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            "<semantics><mrow><mi>∞</mi></mrow>"
            '<annotation encoding="application/x-tex">\\unicode{8734}</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_named_math_space_becomes_em_length(self):
        markdown_text = "$$a\\thickspace b\\!c$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            '<semantics><mrow><mi>a</mi><mspace width="0.278em" /><mi>b</mi>'
            '<mspace width="-0.167em" /><mi>c</mi></mrow>'
            '<annotation encoding="application/x-tex">a\\thickspace b\\!c</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_pseudo_unit_length_is_dropped(self):
        markdown_text = "$$\\llap{a}$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            '<semantics><mrow><mpadded width="0px"><mtext>a</mtext></mpadded></mrow>'
            '<annotation encoding="application/x-tex">\\llap{a}</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)

    def test_align_rows_become_mtable_without_table_attributes(self):
        markdown_text = "$$\\begin{align}a&=b\\\\c&=d\\end{align}$$"
        expected = (
            '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'
            '<semantics><mrow><mtable displaystyle="true">'
            '<mtr><mtd style="text-align: right;"><mi>a</mi></mtd>'
            '<mtd style="text-align: left;"><mi /><mo>=</mo><mi>b</mi></mtd><mtd><mtext>(1)</mtext></mtd></mtr>'
            '<mtr><mtd style="text-align: right;"><mi>c</mi></mtd>'
            '<mtd style="text-align: left;"><mi /><mo>=</mo><mi>d</mi></mtd><mtd><mtext>(2)</mtext></mtd></mtr>'
            "</mtable></mrow>"
            '<annotation encoding="application/x-tex">\\begin{align}a&amp;=b\\\\c&amp;=d\\end{align}</annotation></semantics>'
            "</math>"
        )

        self._assert_conversion(markdown_text, expected)


class TestTexMathPlugin(TexMathTestMixin, unittest.TestCase):
    """Test direct markdown conversion: markdown → HTML+MathML"""

    def _assert_conversion(self, markdown_text: str, expected: str):
        """Test direct markdown to HTML+MathML conversion"""
        result = render_markdown(markdown_text)
        self.assertEqual(result, expected)


class TestTexMathPluginRoundtrip(TexMathTestMixin, unittest.TestCase):
    """Test full roundtrip: markdown → HTML+MathML → Pydantic → string"""

    maxDiff = None

    def _assert_conversion(self, markdown_text: str, expected: str):
        """Test full roundtrip conversion via Pydantic objects"""
        result = render_markdown(markdown_text)

        # Parse to Pydantic objects and back to string
        parsed = ElementTreeBase.from_string(result)
        roundtrip_result = (
            "".join(e.to_xml_string().strip() for e in parsed)
            if isinstance(parsed, list)
            else parsed.to_xml_string().strip()
        )
        self.assertEqual(
            roundtrip_result.replace("\n", "").strip(),
            expected.replace("\n", "").strip(),
        )


class MathConversionErrorTests(unittest.TestCase):
    def test_macros_that_expand_exponentially_raise(self):
        doubled_bodies = r"\def\ma{x}" + "".join(
            rf"\def\m{new}{{{{\m{old}}}{{\m{old}}}}}"
            for old, new in zip("abcdefghijklmnop", "bcdefghijklmnopq")
        )
        for latex in (
            rf"{doubled_bodies}\mq",
            r"\def\a#1{\a{#1#1}}\a{x}",
            r"\newenvironment{e}[1]{#1}{#1}"
            + r"\begin{e}{" * 8
            + "x"
            + r"}\end{e}" * 8,
        ):
            with self.subTest(latex=latex):
                with self.assertRaisesRegex(MathConversionError, "too much LaTeX"):
                    latex_to_mathml(latex)


class UnconvertibleMathTests(unittest.TestCase):
    def test_math_without_an_equivalent_renders_as_its_source(self):
        for latex in (
            r"\foo{a<b}",
            r"\left\foo x\right)",
            r"\frac{x}",
            "x_",
            r"\cancel",
            r"\textcolor{a}",
            r"\href",
            r"\unicode{ZZ}",
            r"\unicode{0xD800}",
            r"\genfrac{a}",
            r"\newcommand{\a}{\a}\a",
            r"\begin{aligned}a&=b\end{aligned}",
            r"\begin{eqnarray}a&=b\end{eqnarray}",
            r"\begin{alignat}{2}a&=b\end{alignat}",
        ):
            source = html.escape(f"$${latex}$$")
            for markdown, expected in (
                (f"$${latex}$$", f"<p>{source}</p>\n"),
                (f"It is $${latex}$$ here.", f"<p>It is {source} here.</p>\n"),
            ):
                with self.subTest(markdown=markdown):
                    with self.assertLogs(
                        "contentcuration.utils.assessment.markdown", "WARNING"
                    ) as logs:
                        rendered = render_markdown(markdown)
                    self.assertEqual(rendered, expected)
                    self.assertIn(latex, logs.output[0])

    def test_ampersands_latex2mathml_reads_still_convert(self):
        cell = '<mtd style="text-align: left;"><mi>{}</mi></mtd>'
        for latex, expected in (
            (r"a \& b", "<mi>a</mi><mi>&amp;</mi><mi>b</mi>"),
            (
                r"\begin{cases}a&b\\c&d\end{cases}",
                f"<mtable><mtr>{cell.format('a')}{cell.format('b')}</mtr>"
                f"<mtr>{cell.format('c')}{cell.format('d')}</mtr></mtable>",
            ),
        ):
            with self.subTest(latex=latex):
                self.assertIn(expected, latex_to_mathml(latex))

    def test_colors_and_lengths_outside_the_mathml_schema_convert(self):
        for latex, expected in (
            (r"\color{orange}{x}", '<mstyle mathcolor="#ffa500"><mrow><mi>x</mi>'),
            (r"\color{BurntOrange}{x}", "<mstyle><mrow><mi>x</mi>"),
            (
                r"\textcolor{red}{x}+y",
                '<mstyle mathcolor="#ff0000"><mrow><mi>x</mi></mrow></mstyle></mrow>'
                "<mo>+</mo><mi>y</mi>",
            ),
            (
                r"\textcolor{dark-grey}{x}",
                '<mstyle mathcolor="#696969"><mrow><mi>x</mi>',
            ),
            (
                r"\color{light-grey}{x}",
                '<mstyle mathcolor="#d3d3d3"><mrow><mi>x</mi>',
            ),
            (
                r"\colorbox{orange}{\textcolor{red}{$ x $}\textcolor{red}{ a\&b }}",
                '<mstyle mathcolor="#ff0000"><mrow><mtext>\xa0a&amp;b\xa0</mtext></mrow>',
            ),
            (
                r"\colorbox{red}{a \colorbox{blue}{b} c}",
                '<mrow><mtext>a\xa0</mtext><mpadded mathbackground="#0000ff">'
                "<mtext>b</mtext></mpadded><mtext>\xa0c</mtext></mrow>",
            ),
            (
                r"\colorbox{yellow}{x}",
                '<mpadded mathbackground="#ffff00"><mtext>x</mtext></mpadded>',
            ),
            (
                r"\colorbox{yellow}{a $x^2$}",
                '<mstyle mathbackground="#ffff00"><mrow><mtext>a\xa0</mtext>'
                "<msup><mi>x</mi><mn>2</mn></msup></mrow></mstyle>",
            ),
            (
                r"\colorbox{dark-grey}{two words}",
                '<mstyle mathbackground="#696969"><mrow><mtext>two\xa0words</mtext>',
            ),
            (r"\colorbox{nocolour}{a b}", "<mstyle><mrow><mtext>a\xa0b</mtext>"),
            (
                r"\colorbox{yellow}{x^2'}",
                '<mstyle mathbackground="#ffff00"><mrow><mtext>x^2\'</mtext>',
            ),
            (
                r"\colorbox{yellow}{50%}",
                '<mstyle mathbackground="#ffff00"><mrow><mtext>50%</mtext>',
            ),
            (
                r"\newcommand{\hl}[1]{\colorbox{yellow}{a #1}}\hl{x}+y",
                '<mrow><mstyle mathbackground="#ffff00"><mrow><mtext>a\xa0</mtext><mi>x</mi>'
                "</mrow></mstyle></mrow><mo>+</mo><mi>y</mi>",
            ),
            (
                r"\colorbox{red}{$a\colorbox{blue}{$b$}$}",
                '<mstyle mathbackground="#ff0000"><mrow><mi>a</mi><mrow>'
                '<mstyle mathbackground="#0000ff"><mrow><mi>b</mi></mrow></mstyle>',
            ),
            (
                r"\colorbox{red}{\text{a {b}}}",
                '<mstyle mathbackground="#ff0000"><mrow><mrow><mtext>a\xa0</mtext>'
                "<mrow><mtext>b</mtext></mrow></mrow></mrow></mstyle>",
            ),
            (
                r"\text{a\textcolor{red}{b}c}",
                '<mtext>a</mtext><mrow><mstyle mathcolor="#ff0000"><mrow><mtext>b</mtext>'
                "</mrow></mstyle></mrow><mtext>c</mtext>",
            ),
            (
                r"\bbox[5px,border: 2px solid red]{x+1}",
                "<mrow><mrow><mrow><mi>x</mi><mo>+</mo><mn>1</mn></mrow></mrow></mrow>",
            ),
            (r"a\mkern 3mu b", '<mi>a</mi><mspace width="0.167em" /><mi>b</mi>'),
            (r"a \above 2bp b", '<mfrac linethickness="2.000pt"><mi>a</mi>'),
        ):
            with self.subTest(latex=latex):
                self.assertIn(expected, latex_to_mathml(latex))

    def test_characters_the_editor_escapes_in_text_show_as_typed(self):
        for latex, text in (
            (r"\text{50\% off}", "50%\xa0off"),
            (r"\text{a\textbraceleft b\textbraceright c}", "a{b}c"),
            (r"\text{Yes\!\lbrack5\euro\rbrack}", "Yes![5€]"),
        ):
            with self.subTest(latex=latex):
                self.assertIn(
                    f"<mtext>{text}</mtext>",
                    render_markdown(f"It is $${latex}$$ here."),
                )

    def test_math_opened_in_a_blockquote_and_closed_after_it_is_text(self):
        self.assertEqual(
            render_markdown("> $$5\n\nThe cost is 5$$"),
            "<blockquote>\n<p>$$5</p>\n</blockquote>\n<p>The cost is 5$$</p>\n",
        )

    def test_editor_color_name_in_text_is_kept(self):
        self.assertIn(
            "<mtext>dark-grey</mtext>",
            render_markdown(r"It is $$\text{dark-grey}$$ here."),
        )

    def test_backslash_in_text_is_kept(self):
        self.assertIn(
            r"<mtext>a\b</mtext>", render_markdown(r"It is $$\text{a\b}$$ here.")
        )


class SizedImageTests(unittest.TestCase):
    """Perseus images, whose size and alignment suffixes are not valid CommonMark."""

    def test_size_suffix_becomes_width_and_height(self):
        self.assertEqual(
            render_markdown("![Test](83ab37e959e03fec7be3e1bf834cb169.jpg =550x364)"),
            '<p><img src="83ab37e959e03fec7be3e1bf834cb169.jpg" alt="Test"'
            ' width="550" height="364" /></p>\n',
        )

    def test_image_without_alt_text(self):
        self.assertEqual(
            render_markdown("![](cs.png =12x34)"),
            '<p><img src="cs.png" alt="" width="12" height="34" /></p>\n',
        )

    def test_align_suffix_is_consumed_but_dropped(self):
        # Consumed so the image parses at all; dropped because QTI's Img has no
        # attribute to carry it.
        self.assertEqual(
            render_markdown("![a](cs.png align=center)"),
            '<p><img src="cs.png" alt="a" /></p>\n',
        )

    def test_size_and_align_together(self):
        self.assertEqual(
            render_markdown("![a](cs.png =12x34 align=right)"),
            '<p><img src="cs.png" alt="a" width="12" height="34" /></p>\n',
        )

    def test_fractional_size_is_rounded(self):
        self.assertEqual(
            render_markdown("![a](cs.png =229.5x287.2)"),
            '<p><img src="cs.png" alt="a" width="230" height="287" /></p>\n',
        )

    def test_src_is_reduced_to_the_bare_filename(self):
        self.assertEqual(
            render_markdown("![a](images/cs.png =12x34)"),
            '<p><img src="cs.png" alt="a" width="12" height="34" /></p>\n',
        )

    def test_image_keeps_its_surrounding_text(self):
        self.assertEqual(
            render_markdown("before ![a](cs.png =1x2) after"),
            '<p>before <img src="cs.png" alt="a" width="1" height="2" /> after</p>\n',
        )

    def test_alt_text_is_escaped(self):
        self.assertEqual(
            render_markdown('![<script>"](cs.png =1x2)'),
            '<p><img src="cs.png" alt="&lt;script&gt;&quot;"'
            ' width="1" height="2" /></p>\n',
        )

    def test_suffixless_image_still_goes_through_the_builtin_rule(self):
        self.assertEqual(
            render_markdown("![a](cs.png)"), '<p><img src="cs.png" alt="a" /></p>\n'
        )

    def test_sized_image_survives_the_model_layer(self):
        # The converter builds its item body by parsing this HTML into the QTI
        # models, which take an integer width and reject an absolute src.
        paragraph = ElementTreeBase.from_string(
            render_markdown("![a](cs.png =229.5x287 align=center)")
        )[0]
        img = paragraph.children[0]
        self.assertEqual(img.src, "cs.png")
        self.assertEqual(img.alt, "a")
        self.assertEqual((img.width, img.height), (230, 287))


class StrikethroughTests(unittest.TestCase):
    """The QTI 3.0 HTML profile has no <s>, so ~~…~~ renders as a decorated span."""

    def test_strikethrough_renders_as_a_decorated_span(self):
        self.assertEqual(
            render_markdown("It is ~~not~~ four."),
            '<p>It is <span style="text-decoration: line-through;">not</span>'
            " four.</p>\n",
        )

    def test_strikethrough_keeps_its_inner_markup(self):
        self.assertEqual(
            render_markdown("~~**gone**~~"),
            '<p><span style="text-decoration: line-through;">'
            "<strong>gone</strong></span></p>\n",
        )

    def test_strikethrough_survives_the_model_layer(self):
        # The converter builds its item body by parsing this HTML into the QTI
        # models, which reject an attribute they do not declare.
        paragraph = ElementTreeBase.from_string(render_markdown("~~gone~~"))[0]
        span = paragraph.children[0]
        self.assertEqual(span.style, "text-decoration: line-through;")


class UnderlineTests(unittest.TestCase):
    """Perseus simple-markdown reads __…__ as an underline, not as strong.

    Studio's editor writes the underline mark that way, and Kolibri renders the
    legacy exercise through Perseus, so that is the grammar the stored markdown
    follows. The QTI 3.0 HTML profile has no <u>, so it renders as a decorated span.
    """

    def test_underline_renders_as_a_decorated_span(self):
        self.assertEqual(
            render_markdown("It is __not__ four."),
            '<p>It is <span style="text-decoration: underline;">not</span> four.</p>\n',
        )

    def test_double_asterisk_is_still_strong(self):
        self.assertEqual(
            render_markdown("It is **very** four."),
            "<p>It is <strong>very</strong> four.</p>\n",
        )

    def test_underline_keeps_its_inner_markup(self):
        self.assertEqual(
            render_markdown("__**both**__"),
            '<p><span style="text-decoration: underline;">'
            "<strong>both</strong></span></p>\n",
        )

    def test_underline_survives_the_model_layer(self):
        paragraph = ElementTreeBase.from_string(render_markdown("__under__"))[0]
        span = paragraph.children[0]
        self.assertEqual(span.style, "text-decoration: underline;")
