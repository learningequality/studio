# flake8: noqa: E501
# Ignore line length issues in this file
# Black will autoformat where possible, so this is not too egregious
# but will allow our long strings where necessary.
import json
import os
import re
import struct
import zipfile
from io import BytesIO
from tempfile import TemporaryDirectory
from unittest import mock
from uuid import uuid4

from django.core.files.storage import default_storage as storage
from django.test import SimpleTestCase
from le_utils.constants import content_kinds
from le_utils.constants import exercises
from le_utils.constants import file_formats
from le_utils.constants import format_presets
from lxml import etree
from PIL import Image
from PIL import ImageCms
from PIL import ImageDraw
from PIL import ImageFile
from PIL import ImageSequence
from PIL import PngImagePlugin

from contentcuration.models import AssessmentItem
from contentcuration.models import ContentNode
from contentcuration.tests.base import StudioTestCase
from contentcuration.tests.testdata import create_studio_file
from contentcuration.tests.testdata import fileobj_exercise_graphie
from contentcuration.tests.testdata import fileobj_exercise_image
from contentcuration.tests.utils.qti.test_convert import _normalize_xml
from contentcuration.tests.utils.qti.test_media import _with_latex_spans
from contentcuration.tests.utils.qti.test_perseus_derive import _text_item
from contentcuration.tests.utils.qti.test_perseus_derive import TOLERANCE_ITEM
from contentcuration.tests.utils.qti.test_validation import _item_xml
from contentcuration.tests.utils.qti.test_validation import ITEM_2_CHOICE_ITEM
from contentcuration.tests.utils.qti.test_validation import SINGLE_HINT_CATALOG
from contentcuration.tests.utils.qti.test_validation import VALID_CHOICE_ITEM
from contentcuration.utils.assessment.base import resize_image
from contentcuration.utils.assessment.perseus import answerless_input_ids
from contentcuration.utils.assessment.perseus import PerseusExerciseGenerator
from contentcuration.utils.assessment.qti.archive import hex_to_qti_id
from contentcuration.utils.assessment.qti.archive import QTIExerciseGenerator
from contentcuration.utils.assessment.qti.constants import MATHML_NAMESPACE
from contentcuration.utils.assessment.qti.imsmanifest import (
    get_assessment_ids_from_manifest,
)
from contentcuration.utils.assessment.qti.validation import parse_qti_xml
from contentcuration.utils.assessment.qti.validation import validate_qti_item

UNRESIZABLE_IMAGE_BYTES = b"not an image"


def _canonical_xml(xml_string):
    return etree.tostring(
        etree.fromstring(_normalize_xml(xml_string).encode("utf-8")), method="c14n"
    )


def _create_unresizable_image():
    return create_studio_file(
        UNRESIZABLE_IMAGE_BYTES, preset=format_presets.EXERCISE_IMAGE, ext="jpg"
    )["db_file"]


def _animated_gif_bytes(size=(120, 90), **save_kwargs):
    frames = [Image.new("RGB", size, color=c) for c in ("red", "blue", "green")]
    buffer = BytesIO()
    frames[0].save(
        buffer, "GIF", save_all=True, append_images=frames[1:], **save_kwargs
    )
    return buffer.getvalue()


def _moving_block_gif_bytes():
    # A red block crosses a transparent background, one third per frame
    frames = []
    for left in (0, 40, 80):
        frame = Image.new("RGBA", (120, 90), (0, 0, 0, 0))
        frame.paste((255, 0, 0, 255), (left, 0, left + 40, 90))
        frames.append(frame)
    buffer = BytesIO()
    frames[0].save(buffer, "GIF", save_all=True, append_images=frames[1:], disposal=2)
    return buffer.getvalue()


def _dotted_gif_bytes():
    # 1px dots stay put while a block moves along the bottom edge
    frames = []
    for left in (0, 100, 200):
        frame = Image.new("RGB", (400, 300), "white")
        for x in range(0, 400, 8):
            for y in range(0, 240, 8):
                frame.putpixel((x, y), (0, 0, 0))
        frame.paste((255, 0, 0), (left, 260, left + 40, 300))
        frames.append(frame)
    buffer = BytesIO()
    frames[0].save(buffer, "GIF", save_all=True, append_images=frames[1:])
    return buffer.getvalue()


def _red_thirds(content):
    thirds = []
    with Image.open(BytesIO(content)) as f:
        for index in range(f.n_frames):
            f.seek(index)
            frame = f.convert("RGBA")
            thirds.append(
                "".join(
                    "R"
                    if frame.getpixel((x, frame.height // 2)) == (255, 0, 0, 255)
                    else "."
                    for x in (frame.width // 6, frame.width // 2, frame.width * 5 // 6)
                )
            )
    return thirds


def _assert_animated_60x45(test, content):
    with Image.open(BytesIO(content)) as f:
        test.assertEqual((f.size, f.n_frames), ((60, 45), 3))


def _exif_rotated_jpeg_bytes(image_format="JPEG", **save_kwargs):
    # Stored 400x300 with the left half red; orientation 6 displays it
    # 300x400 with the red half on top.
    stored = Image.new("RGB", (400, 300), color="blue")
    stored.paste("red", (0, 0, 200, 300))
    exif = Image.Exif()
    exif[0x0112] = 6
    buffer = BytesIO()
    stored.save(buffer, image_format, exif=exif, **save_kwargs)
    return buffer.getvalue()


def _jpeg_with_exif(tiff):
    # A 400x300 JPEG whose EXIF segment holds ``tiff`` as written, valid or not
    buffer = BytesIO()
    Image.new("RGB", (400, 300), "blue").save(buffer, "JPEG")
    payload = b"Exif\x00\x00" + tiff
    app1 = b"\xff\xe1" + (len(payload) + 2).to_bytes(2, "big") + payload
    # The APP1 segment goes straight after the start-of-image marker
    return buffer.getvalue()[:2] + app1 + buffer.getvalue()[2:]


def _mpo_bytes():
    # A phone-camera JPEG with an embedded second image, which Pillow opens as MPO
    return _exif_rotated_jpeg_bytes(
        "MPO", save_all=True, append_images=[Image.new("RGB", (400, 300))]
    )


_FORMULA = '<span data-latex="x^2"></span>'
FORMULA_CHOICE_ITEM = _with_latex_spans(
    f"Is {_FORMULA} even?", f"Try {_FORMULA}."
).replace(">Option A<", f">{_FORMULA}<")


SVG_BYTES = b'<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"/>'


def _svg_size(content):
    root = etree.fromstring(content)
    return root.get("width"), root.get("height")


def _noisy_jpeg_bytes(quality=95, **save_kwargs):
    buffer = BytesIO()
    Image.effect_noise((400, 300), 64).convert("RGB").save(
        buffer, "JPEG", quality=quality, **save_kwargs
    )
    return buffer.getvalue()


def _png_bytes(size):
    buffer = BytesIO()
    Image.new("RGB", size, color="blue").save(buffer, "PNG")
    return buffer.getvalue()


def _flat_colour_png_bytes():
    """A 400x300 diagram-like PNG whose downscale anti-aliases into a larger file."""
    image = Image.new("RGB", (400, 300), "white")
    draw = ImageDraw.Draw(image)
    for index in range(300):
        x, y = index * 37 % 400, index * 53 % 300
        draw.ellipse(
            [x, y, x + 20, y + 20], fill=(index * 71 % 256, index * 13 % 256, 90)
        )
    buffer = BytesIO()
    image.save(buffer, "PNG")
    return buffer.getvalue()


def _assert_upright_150x200(test, content):
    with Image.open(BytesIO(content)) as f:
        test.assertEqual(f.size, (150, 200))
        red, _, blue = f.convert("RGB").getpixel((130, 20))
        test.assertGreater(red, blue)
        red, _, blue = f.convert("RGB").getpixel((20, 180))
        test.assertGreater(blue, red)


class TestResizeImage(SimpleTestCase):
    def _save(self, image, fmt, **kwargs):
        buffer = BytesIO()
        image.save(buffer, fmt, **kwargs)
        return buffer.getvalue()

    def _moving_square_gif(self):
        frames = []
        for i in range(20):
            frame = Image.new("RGB", (400, 300), "white")
            frame.paste((255, 0, 0), (i * 5, 50, i * 5 + 60, 110))
            frames.append(frame)
        return self._save(
            frames[0], "GIF", save_all=True, append_images=frames[1:], duration=50
        )

    def _transparent_gif_opaque_pixels(self, frames, width, height):
        data = self._save(
            frames[0],
            "GIF",
            save_all=True,
            append_images=frames[1:],
            duration=100,
            disposal=2,
        )

        result = resize_image(data, width, height)

        opaque = []
        with Image.open(BytesIO(result)) as img:
            for i in range(len(frames)):
                img.seek(i)
                alpha = img.convert("RGBA").getchannel("A")
                opaque.append(width * height - alpha.histogram()[0])
        return opaque

    def test_downscaled_transparent_gif_has_no_opaque_fringe(self):
        frames = []
        for i in range(3):
            frame = Image.new("RGBA", (150, 150), (0, 0, 0, 0))
            ImageDraw.Draw(frame).ellipse((25, 25 + i, 125, 125 + i), (255, 0, 0, 255))
            frames.append(frame)

        for opaque in self._transparent_gif_opaque_pixels(frames, 50, 50):
            # A 33.3px disc covers ~873 pixels.
            self.assertGreater(opaque, 830)
            self.assertLess(opaque, 920)

    def test_downscaled_transparent_gif_keeps_thin_strokes(self):
        frames = []
        for i in range(3):
            frame = Image.new("RGBA", (300, 300), (0, 0, 0, 0))
            for x in range(10 + i, 300, 20):
                ImageDraw.Draw(frame).line((x, 0, x, 299), (0, 0, 0, 255))
            frames.append(frame)

        for opaque in self._transparent_gif_opaque_pixels(frames, 150, 150):
            # 15 half-pixel-wide lines cover ~1125 pixels.
            self.assertGreater(opaque, 1000)

    @mock.patch.object(ImageFile, "LOAD_TRUNCATED_IMAGES", True)
    def test_gif_truncated_in_a_frame_header_still_resizes(self):
        # Cuts inside the second and third frame headers: probing n_frames fails.
        gif = self._moving_square_gif()
        for cut, n_frames in ((830, 1), (1100, 2)):
            with self.subTest(cut=cut):
                data = gif[:cut]
                with Image.open(BytesIO(data)) as img:
                    img.load()
                    with self.assertRaises((IndexError, struct.error)):
                        img.n_frames

                result = resize_image(data, 200, 150)

                self.assertIsNotNone(result)
                with Image.open(BytesIO(result)) as img:
                    self.assertEqual((img.size, img.n_frames), ((200, 150), n_frames))

    @mock.patch.object(ImageFile, "LOAD_TRUNCATED_IMAGES", True)
    def test_truncated_apng_keeps_decoded_frames(self):
        frames = []
        for i in range(10):
            frame = Image.new("RGBA", (120, 90), "white")
            frame.paste((255, 0, 0, 255), (i * 5, 10, i * 5 + 30, 40))
            frames.append(frame)
        data = self._save(
            frames[0], "PNG", save_all=True, append_images=frames[1:], duration=50
        )

        result = resize_image(data[: len(data) // 2], 60, 45)

        self.assertIsNotNone(result)
        with Image.open(BytesIO(result)) as img:
            self.assertEqual(img.size, (60, 45))
            self.assertGreater(img.n_frames, 1)

    def test_play_once_gif_stays_play_once(self):
        data = _animated_gif_bytes()
        with Image.open(BytesIO(data)) as img:
            self.assertNotIn("loop", img.info)

        result = resize_image(data, 60, 45)

        with Image.open(BytesIO(result)) as img:
            self.assertNotIn("loop", img.info)


INVALID_CHOICE_ITEM = VALID_CHOICE_ITEM.replace(
    'orientation="vertical"', 'orientation="sideways"'
)


def _exercise_data(items):
    return {
        "mastery_model": exercises.M_OF_N,
        "randomize": True,
        "n": len(items),
        "m": 1,
        "all_assessment_items": [item.assessment_id for item in items],
        "assessment_mapping": {item.assessment_id: item.type for item in items},
    }


class TestPerseusExerciseCreation(StudioTestCase):
    """
    Tests for the create_perseus_exercise function which handles exercise file generation.

    These tests verify that the function correctly packages assessment items,
    images, and other resources into a valid Perseus exercise zip file.

    These tests were generated using Claude Sonnet 3.7 Extended thinking.
    All tests, bar the image resizing tests, were then heavily edited to better fit the test
    cases. The image resizing tests are committed here mostly unmodified.
    """

    def setUp(self):
        self.setUpBase()

        # Create an exercise node
        self.exercise_node = ContentNode.objects.create(
            title="Test Exercise",
            node_id="1234567890abcdef1234567890abcded",
            content_id="fedcba0987654321fedcba0987654321",
            kind_id=content_kinds.EXERCISE,
            parent=self.channel.main_tree,
            extra_fields=json.dumps(
                {
                    "randomize": True,
                    "options": {
                        "completion_criteria": {
                            "model": "mastery",
                            "threshold": {
                                "mastery_model": exercises.M_OF_N,
                                "m": 3,
                                "n": 5,
                            },
                        }
                    },
                }
            ),
        )

    def _create_assessment_item(
        self, item_type, question_text, answers, hints=None, assessment_id=None
    ):
        """Helper to create assessment items with the right structure"""
        if hints is None:
            hints = [{"hint": "This is a hint", "order": 1}]

        item = AssessmentItem.objects.create(
            contentnode=self.exercise_node,
            assessment_id=assessment_id or uuid4().hex,
            type=item_type,
            question=question_text,
            answers=json.dumps(answers),
            hints=json.dumps(hints),
            raw_data="{}",
            order=len(self.exercise_node.assessment_items.all()) + 1,
            randomize=True,
        )
        return item

    def _create_perseus_zip(self, exercise_data):
        generator = PerseusExerciseGenerator(
            self.exercise_node,
            exercise_data,
            self.channel.id,
            "en-US",
            user_id=self.user.id,
        )
        return generator.create_exercise_archive()

    def _perseus_input_values(self, answers):
        """Values the Perseus numeric-input renders for an input question."""
        item = self._create_assessment_item(
            exercises.INPUT_QUESTION, "What is the answer?", answers
        )
        self._create_perseus_zip(_exercise_data([item]))
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.EXERCISE)
        zip_file, _ = self._validate_perseus_zip(exercise_file)
        item_json = json.loads(zip_file.read(f"{item.assessment_id}.json"))
        widget = item_json["question"]["widgets"]["numeric-input 1"]
        return [answer["value"] for answer in widget["options"]["answers"]]

    def _validate_perseus_zip(self, exercise_file):
        """Helper to validate the structure of the Perseus zip file"""
        # Use Django's storage backend to read the file
        with storage.open(exercise_file.file_on_disk.name, "rb") as f:
            zip_data = f.read()

        zip_file = zipfile.ZipFile(BytesIO(zip_data))

        # Check that the exercise.json file exists and is valid JSON
        assert (
            "exercise.json" in zip_file.namelist()
        ), "exercise.json not found in zip file"
        exercise_data = json.loads(zip_file.read("exercise.json").decode("utf-8"))

        assert (
            "all_assessment_items" in exercise_data
        ), "all_assessment_items missing in exercise data"
        assert (
            "mastery_model" in exercise_data
        ), "mastery_model missing in exercise data"

        # Check that each assessment item has a corresponding JSON file
        for item_id in exercise_data["all_assessment_items"]:
            assert (
                f"{item_id}.json" in zip_file.namelist()
            ), f"JSON file for item {item_id} missing"
            try:
                item_json = json.loads(zip_file.read(f"{item_id}.json").decode("utf-8"))
            except json.JSONDecodeError:
                self.fail(f"Invalid JSON data for {item_id}")

            self.assertIn("question", item_json)
            self.assertIn("answerArea", item_json)
            self.assertIn("itemDataVersion", item_json)
            self.assertIn("hints", item_json)

        # Return the zip object and data for additional assertions
        return zip_file, exercise_data

    def test_basic_exercise_creation(self):
        """Test the basic creation of a Perseus exercise with a single question"""
        # Create a simple multiple choice question
        item = self._create_assessment_item(
            exercises.SINGLE_SELECTION,
            "What is 2+2?",
            [
                {"answer": "4", "correct": True, "order": 1},
                {"answer": "3", "correct": False, "order": 2},
                {"answer": "5", "correct": False, "order": 3},
            ],
            assessment_id="1234567890abcdef1234567890abcdef",
        )

        # Create the exercise data structure
        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 5,
            "m": 3,
            "all_assessment_items": [item.assessment_id],
            "assessment_mapping": {item.assessment_id: exercises.SINGLE_SELECTION},
        }

        # Call the function to create the Perseus exercise
        self._create_perseus_zip(exercise_data)

        # Verify that a file was created for the node
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.EXERCISE)
        self.assertIsNotNone(exercise_file)
        self.assertEqual(exercise_file.file_format_id, file_formats.PERSEUS)

        # Validate the contents of the zip file
        zip_file, parsed_data = self._validate_perseus_zip(exercise_file)

        # Verify specific content details
        self.assertEqual(parsed_data["all_assessment_items"], [item.assessment_id])
        self.assertEqual(parsed_data["m"], 3)
        self.assertEqual(parsed_data["n"], 5)
        self.assertTrue(parsed_data["randomize"])

        # Check that the assessment item file contains the expected content
        item_json = json.loads(
            zip_file.read(f"{item.assessment_id}.json").decode("utf-8")
        )
        self.assertIn("What is 2+2?", item_json["question"]["content"])
        answers = item_json["question"]["widgets"]["radio 1"]["options"]["choices"]
        self.assertEqual(len(answers), 3)
        self.assertTrue(
            any(ans["content"] == "4" and ans["correct"] for ans in answers)
        )

        # Hard code the generated checksum for the file for this test.
        # Only change this and the contents of this test if we have decided that
        # we are deliberately changing the archive generation algorithm for perseus files.
        self.assertEqual(exercise_file.checksum, "0ec7e964b466ebc76e81e175570e97f1")

    def test_multiple_images_index_mismatch_regression(self):
        """Regression test for index mismatch bug in process_image_strings method.

        When content is modified inside the re.finditer loop, subsequent matches
        point to invalid positions due to string length changes, resulting in
        malformed image processing.
        """
        # Create three image files - use mix of resized and non-resized images
        # to trigger different replacement lengths
        image1 = fileobj_exercise_image(size=(100, 100), color="red")
        image2 = fileobj_exercise_image(size=(200, 200), color="blue")
        image3 = fileobj_exercise_image(size=(300, 300), color="green")

        # Create URLs for all images
        image1_url = exercises.CONTENT_STORAGE_FORMAT.format(image1.filename())
        image2_url = exercises.CONTENT_STORAGE_FORMAT.format(image2.filename())
        image3_url = exercises.CONTENT_STORAGE_FORMAT.format(image3.filename())

        # Create question with multiple images - mix of resized and original
        # This should create different length replacements
        question_text = (
            f"First image (resized): ![img1]({image1_url} =50x50)\n"
            f"Second image (original): ![img2]({image2_url})\n"
            f"Third image (resized): ![img3]({image3_url} =70x70)"
        )

        item = self._create_assessment_item(
            exercises.SINGLE_SELECTION,
            question_text,
            [{"answer": "Answer", "correct": True, "order": 1}],
        )

        # Associate all images with the assessment item
        for img in [image1, image2, image3]:
            img.assessment_item = item
            img.save()

        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 1,
            "m": 1,
            "all_assessment_items": [item.assessment_id],
            "assessment_mapping": {item.assessment_id: exercises.SINGLE_SELECTION},
        }

        # Create the Perseus exercise
        self._create_perseus_zip(exercise_data)
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.EXERCISE)
        zip_file, _ = self._validate_perseus_zip(exercise_file)

        # Get the Perseus item JSON content
        item_json = json.loads(
            zip_file.read(f"{item.assessment_id}.json").decode("utf-8")
        )
        question_content = item_json["question"]["content"]

        # Extract all markdown image references using the same pattern as the code
        markdown_pattern = r"!\[([^\]]*)\]\(([^)]+)\)"
        matches = re.findall(markdown_pattern, question_content)

        # Check that we have exactly 3 well-formed image references
        # If the bug exists, we might get malformed content due to index mismatch
        self.assertEqual(
            len(matches),
            3,
            f"Expected 3 image references, found {len(matches)} in content: {question_content}",
        )

        # Verify each match has proper structure
        for i, (alt_text, _) in enumerate(matches):
            expected_alt = f"img{i+1}"
            self.assertEqual(
                alt_text,
                expected_alt,
                f"Image {i+1} alt text malformed: got '{alt_text}', expected '{expected_alt}'",
            )

        # Verify that width and height are properly included in the question images
        question_images = item_json["question"]["images"]

        self.assertEqual(
            len(question_images),
            2,
            f"Expected 2 image entries with dimensions, found {len(question_images)}: {list(question_images.keys())}",
        )

        # Verify that we have images with the expected dimensions
        for image_name, image_data in question_images.items():
            width, height = image_data["width"], image_data["height"]
            if width == 50 and height != 50:
                self.fail("Should find image with 50x50 dimensions")
            elif width == 70 and height != 70:
                self.fail("Should find image with 70x70 dimensions")

    def test_exercise_with_image(self):
        image_file = fileobj_exercise_image()

        # Create a question with image
        image_url = exercises.CONTENT_STORAGE_FORMAT.format(f"{image_file.filename()}")
        question_text = f"Identify the shape: ![shape]({image_url})"
        item = self._create_assessment_item(
            exercises.SINGLE_SELECTION,
            question_text,
            [
                {"answer": "Circle", "correct": True, "order": 1},
                {"answer": "Square", "correct": False, "order": 2},
            ],
        )

        # Associate the image with the assessment item
        image_file.assessment_item = item
        image_file.save()

        # Create the exercise data
        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 3,
            "m": 2,
            "all_assessment_items": [item.assessment_id],
            "assessment_mapping": {item.assessment_id: exercises.SINGLE_SELECTION},
        }

        # Create the Perseus exercise
        self._create_perseus_zip(exercise_data)

        # Verify that a file was created
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.EXERCISE)

        # Validate the zip file
        zip_file, _ = self._validate_perseus_zip(exercise_file)

        # Check that the image file was included in the zip
        image_path = f"images/{image_file.filename()}"
        self.assertIn(image_path, zip_file.namelist())

        # Check that the question references the correct image path
        item_json = json.loads(
            zip_file.read(f"{item.assessment_id}.json").decode("utf-8")
        )
        self.assertIn(
            f"${exercises.IMG_PLACEHOLDER}/{image_path}",
            item_json["question"]["content"],
        )

    def test_exercise_with_image_no_attached_file(self):
        """Identical to the previous test, but fails to attach the file object to the assessment item"""
        image_file = fileobj_exercise_image()

        # Create a question with image
        image_url = exercises.CONTENT_STORAGE_FORMAT.format(f"{image_file.filename()}")
        question_text = f"Identify the shape: ![shape]({image_url})"
        item = self._create_assessment_item(
            exercises.SINGLE_SELECTION,
            question_text,
            [
                {"answer": "Circle", "correct": True, "order": 1},
                {"answer": "Square", "correct": False, "order": 2},
            ],
        )

        # Create the exercise data
        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 3,
            "m": 2,
            "all_assessment_items": [item.assessment_id],
            "assessment_mapping": {item.assessment_id: exercises.SINGLE_SELECTION},
        }

        # Create the Perseus exercise
        self._create_perseus_zip(exercise_data)

        # Verify that a file was created
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.EXERCISE)

        # Validate the zip file
        zip_file, _ = self._validate_perseus_zip(exercise_file)

        # Check that the image file was included in the zip
        image_path = f"images/{image_file.filename()}"
        self.assertIn(image_path, zip_file.namelist())

        # Check that the question references the correct image path
        item_json = json.loads(
            zip_file.read(f"{item.assessment_id}.json").decode("utf-8")
        )
        self.assertIn(
            f"${exercises.IMG_PLACEHOLDER}/{image_path}",
            item_json["question"]["content"],
        )

    def test_exercise_with_image_deleted_file_object(self):
        """Identical to the previous test, but deletes the file object"""
        image_file = fileobj_exercise_image()

        # Create a question with image
        image_url = exercises.CONTENT_STORAGE_FORMAT.format(f"{image_file.filename()}")
        question_text = f"Identify the shape: ![shape]({image_url})"
        item = self._create_assessment_item(
            exercises.SINGLE_SELECTION,
            question_text,
            [
                {"answer": "Circle", "correct": True, "order": 1},
                {"answer": "Square", "correct": False, "order": 2},
            ],
        )

        # Create the exercise data
        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 3,
            "m": 2,
            "all_assessment_items": [item.assessment_id],
            "assessment_mapping": {item.assessment_id: exercises.SINGLE_SELECTION},
        }

        image_file.delete()

        # Create the Perseus exercise
        self._create_perseus_zip(exercise_data)

        # Verify that a file was created
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.EXERCISE)

        # Validate the zip file
        zip_file, _ = self._validate_perseus_zip(exercise_file)

        # Check that the image file was included in the zip
        image_path = f"images/{image_file.filename()}"
        self.assertIn(image_path, zip_file.namelist())

        # Check that the question references the correct image path
        item_json = json.loads(
            zip_file.read(f"{item.assessment_id}.json").decode("utf-8")
        )
        self.assertIn(
            f"${exercises.IMG_PLACEHOLDER}/{image_path}",
            item_json["question"]["content"],
        )

    def _create_perseus_item(self):
        with open(
            os.path.join(
                os.path.dirname(__file__), "perseus_question_new_bar_graphs.json"
            )
        ) as f:
            perseus_json = f.read()

        graphie_ids = [
            "d855aefe9a722f9a794b0883ebcdb8c37b4ba0c7",
            "95262ebaf42bdd1929e5d6d1e2853d3eb0a5cc74",
            "ab207c6f38c887130b68c078e6158a87aab60c45",
        ]

        graphie_files = []

        for graphie_id in graphie_ids:
            graphie_url = f"cdn.kastatic.org/ka-perseus-graphie/{graphie_id}"

            # Create a graphie file
            graphie_file = fileobj_exercise_graphie(original_filename=graphie_id)
            graphie_files.append(graphie_file)

            graphie_path = exercises.CONTENT_STORAGE_FORMAT.format(graphie_id)

            perseus_json = perseus_json.replace(graphie_url, graphie_path)

        item = AssessmentItem.objects.create(
            contentnode=self.exercise_node,
            assessment_id="fedcba0987654321fedcba0987654321",
            type=exercises.PERSEUS_QUESTION,
            raw_data=perseus_json,
            order=len(self.exercise_node.assessment_items.all()) + 1,
            randomize=True,
        )

        for graphie_file in graphie_files:
            graphie_file.assessment_item = item
            graphie_file.save()

        return item, graphie_files

    def test_write_raw_perseus_assets_returns_paths_and_writes_files(self):
        """`_write_raw_perseus_assets` writes an item's images/graphie assets into
        the given directory and returns their package-relative paths."""
        image_file = fileobj_exercise_image()
        graphie_file = fileobj_exercise_graphie(original_filename="mygraphie")

        item = AssessmentItem.objects.create(
            contentnode=self.exercise_node,
            assessment_id="fedcba0987654321fedcba0987654321",
            type=exercises.PERSEUS_QUESTION,
            raw_data="{}",
            order=1,
            randomize=True,
        )
        image_file.assessment_item = item
        image_file.save()
        graphie_file.assessment_item = item
        graphie_file.save()

        generator = PerseusExerciseGenerator(
            self.exercise_node, {}, self.channel.id, "en-US", user_id=self.user.id
        )
        with TemporaryDirectory() as tempdir:
            generator.tempdir = tempdir
            written = generator._write_raw_perseus_assets(item, "perseus/images")

            image_path = (
                f"perseus/images/{image_file.checksum}.{image_file.file_format_id}"
            )
            svg_path = f"perseus/images/{graphie_file.original_filename}.svg"
            json_path = f"perseus/images/{graphie_file.original_filename}-data.json"

            self.assertIn(image_path, written)
            self.assertIn(svg_path, written)
            self.assertIn(json_path, written)

            for path in (image_path, svg_path, json_path):
                self.assertTrue(os.path.exists(os.path.join(tempdir, path)))

    def test_exercise_with_graphie(self):
        """Test creating an exercise with graphie files (SVG+JSON pairs)"""

        item, graphie_files = self._create_perseus_item()

        # Create the exercise data
        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 3,
            "m": 2,
            "all_assessment_items": [item.assessment_id],
            "assessment_mapping": {item.assessment_id: exercises.PERSEUS_QUESTION},
        }

        # Create the Perseus exercise
        self._create_perseus_zip(exercise_data)

        # Verify that a file was created
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.EXERCISE)

        # Validate the zip file
        zip_file, _ = self._validate_perseus_zip(exercise_file)

        with zip_file.open(f"{item.assessment_id}.json") as f:
            processed_perseus_json = f.read().decode("utf-8")

        for graphie_file in graphie_files:
            filename = graphie_file.original_filename
            # Check that both SVG and JSON parts of the graphie were included
            svg_path = f"images/{filename}.svg"
            json_path = f"images/{filename}-data.json"
            self.assertIn(svg_path, zip_file.namelist())
            self.assertIn(json_path, zip_file.namelist())

            # Verify the content of the SVG and JSON files
            svg_content = zip_file.read(svg_path).decode("utf-8")
            json_content = zip_file.read(json_path).decode("utf-8")
            self.assertIn("<svg>", svg_content)
            self.assertIn("version", json_content)

            # The preceding $ here seems to have been unintended, as it was originally meant to be stripped out
            # of the URL using exercises.CONTENT_STORAGE_REGEX. However, this is not used for URL replacement,
            # and instead, we just do a replace using the CONTENT_STORAGE_PLACEHOLDER that does not have the preceding $
            # meaning that the resultant paths are preceded by $ and the IMG_PLACEHOLDER.
            self.assertIn(
                f"web+graphie://${exercises.IMG_PLACEHOLDER}/images/{filename}",
                processed_perseus_json,
            )

    def _assert_only_perseus_item_packaged(self, perseus_item, answerless):
        with self.assertLogs(level="WARNING") as logs:
            self._create_perseus_zip(_exercise_data([perseus_item, answerless]))
        self.assertTrue(any("no correct answer" in message for message in logs.output))
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.EXERCISE)
        zip_file, exercise_data = self._validate_perseus_zip(exercise_file)
        self.assertNotIn(f"{answerless.assessment_id}.json", zip_file.namelist())
        self.assertEqual(
            exercise_data["all_assessment_items"], [perseus_item.assessment_id]
        )
        self.assertEqual(
            exercise_data["assessment_mapping"],
            {perseus_item.assessment_id: exercises.PERSEUS_QUESTION},
        )
        return zip_file

    def test_answerless_input_question_is_left_out(self):
        perseus_item, _ = self._create_perseus_item()
        for answers in (
            [{"answer": "", "correct": True, "order": 1}],
            [{"answer": False, "correct": True, "order": 1}],
            [{"answer": None, "order": 1}],
            [{"answer": "5", "correct": False, "order": 1}],
            [],
        ):
            with self.subTest(answers=answers):
                answerless = self._create_assessment_item(
                    exercises.INPUT_QUESTION, "What is 2+3?", answers
                )
                self._assert_only_perseus_item_packaged(perseus_item, answerless)
                answerless.delete()

    def test_answerless_input_question_images_are_not_packaged(self):
        perseus_item, _ = self._create_perseus_item()
        image_file = fileobj_exercise_image()
        image_url = exercises.CONTENT_STORAGE_FORMAT.format(image_file.filename())
        answerless = self._create_assessment_item(
            exercises.INPUT_QUESTION,
            f"How many sides? ![shape]({image_url})",
            [{"answer": "", "correct": True, "order": 1}],
        )
        image_file.assessment_item = answerless
        image_file.save()
        zip_file = self._assert_only_perseus_item_packaged(perseus_item, answerless)
        self.assertNotIn(f"images/{image_file.filename()}", zip_file.namelist())

    @mock.patch.dict(os.environ, {"BRANCH_ENVIRONMENT": ""})
    def test_bad_checksum_image_input_answer_raises_outside_master(self):
        perseus_item, _ = self._create_perseus_item()
        image_only = self._create_assessment_item(
            exercises.INPUT_QUESTION,
            "What is 2+3?",
            [
                {
                    "answer": f"![]({exercises.CONTENT_STORAGE_FORMAT.format('nothex.png')})",
                    "correct": True,
                    "order": 1,
                }
            ],
        )
        with self.assertRaises(ValueError):
            self._create_perseus_zip(_exercise_data([perseus_item, image_only]))

    @mock.patch.dict(os.environ, {"BRANCH_ENVIRONMENT": ""})
    def test_bad_checksum_image_input_answer_is_answerless_outside_master(self):
        # Publish calls this on unchanged nodes too, so it must not raise.
        image_only = self._create_assessment_item(
            exercises.INPUT_QUESTION,
            "What is 2+3?",
            [
                {
                    "answer": f"![]({exercises.CONTENT_STORAGE_FORMAT.format('nothex.png')})",
                    "correct": True,
                    "order": 1,
                }
            ],
        )
        self.assertEqual(
            answerless_input_ids(self.exercise_node), {image_only.assessment_id}
        )

    def test_unit_keeps_answerless_input_question(self):
        self.exercise_node.kind_id = content_kinds.TOPIC
        self.exercise_node.save()
        perseus_item, _ = self._create_perseus_item()
        answerless = self._create_assessment_item(
            exercises.INPUT_QUESTION,
            "What is 2+3?",
            [{"answer": "", "correct": True, "order": 1}],
        )
        self._create_perseus_zip(_exercise_data([perseus_item, answerless]))
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.EXERCISE)
        zip_file, exercise_data = self._validate_perseus_zip(exercise_file)
        self.assertIn(f"{answerless.assessment_id}.json", zip_file.namelist())
        self.assertEqual(
            exercise_data["all_assessment_items"],
            [perseus_item.assessment_id, answerless.assessment_id],
        )

    def test_numeric_input_answers_are_read(self):
        for answer, numbers in (
            (0, [0]),
            (4.5, [4.5]),
            ("+-3", []),
        ):
            with self.subTest(answer=answer):
                self.assertEqual(
                    self._perseus_input_values(
                        [{"answer": answer, "correct": True, "order": 1}]
                    ),
                    numbers,
                )
                self.exercise_node.assessment_items.all().delete()

    def test_incorrect_input_answers_are_dropped(self):
        values = self._perseus_input_values(
            [
                {"answer": "4", "correct": True, "order": 1},
                {"answer": 5, "correct": False, "order": 2},
                {"answer": "6", "correct": False, "order": 3},
            ]
        )
        self.assertEqual(values, [4])

    def test_formula_processing(self):
        """Test that formulas are properly processed in exercises"""
        # Create a question with LaTeX formulas
        question_text = "Solve: $$\\frac{x}{2} = 3$$"
        item = self._create_assessment_item(
            exercises.INPUT_QUESTION,
            question_text,
            [{"answer": "6", "correct": True, "order": 1}],
        )

        # Create the exercise data
        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 1,
            "m": 1,
            "all_assessment_items": [item.assessment_id],
            "assessment_mapping": {item.assessment_id: exercises.INPUT_QUESTION},
        }

        # Create the Perseus exercise
        self._create_perseus_zip(exercise_data)

        # Verify that a file was created
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.EXERCISE)

        # Validate the zip file
        zip_file, _ = self._validate_perseus_zip(exercise_file)

        # Check that the formula was properly processed
        item_json = json.loads(
            zip_file.read(f"{item.assessment_id}.json").decode("utf-8")
        )
        self.assertIn("$\\frac{x}{2} = 3$", item_json["question"]["content"])

    def test_input_question_drops_non_finite_answers(self):
        answers = ["6", "1e400", "-1e400", "1" * 401, "1" * 401 + "/" + "1" * 401]
        values = self._perseus_input_values(
            [
                {"answer": answer, "correct": True, "order": order}
                for order, answer in enumerate(answers, start=1)
            ]
        )
        self.assertEqual(values, [6.0])

    def test_multiple_formula_processing(self):
        """Test that formulas are properly processed in exercises"""
        # Create a question with LaTeX formulas
        question_text = "Solve: $$\\frac{x}{2} = 3$$ or maybe $$\\frac{y}{2} = 7$$"
        item = self._create_assessment_item(
            exercises.INPUT_QUESTION,
            question_text,
            [{"answer": "6", "correct": True, "order": 1}],
        )

        # Create the exercise data
        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 1,
            "m": 1,
            "all_assessment_items": [item.assessment_id],
            "assessment_mapping": {item.assessment_id: exercises.INPUT_QUESTION},
        }

        # Create the Perseus exercise
        self._create_perseus_zip(exercise_data)

        # Verify that a file was created
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.EXERCISE)

        # Validate the zip file
        zip_file, _ = self._validate_perseus_zip(exercise_file)

        # Check that the formula was properly processed
        item_json = json.loads(
            zip_file.read(f"{item.assessment_id}.json").decode("utf-8")
        )
        self.assertIn(
            "Solve: $\\frac{x}{2} = 3$ or maybe $\\frac{y}{2} = 7$",
            item_json["question"]["content"],
        )

    def test_multiple_question_types(self):
        """Test creating an exercise with multiple question types"""
        # Create different types of questions

        image_file = fileobj_exercise_image()
        image_url = exercises.CONTENT_STORAGE_FORMAT.format(f"{image_file.filename()}")
        item1 = self._create_assessment_item(
            exercises.SINGLE_SELECTION,
            f"![2 + 2]({image_url})\nWhat is 2+2?",
            [
                {"answer": "4", "correct": True, "order": 1},
                {"answer": "5", "correct": False, "order": 2},
            ],
            assessment_id="1234567890abcdef1234567890abcdef",
        )

        image_file.assessment_item = item1
        image_file.save()

        item2 = self._create_assessment_item(
            exercises.MULTIPLE_SELECTION,
            "Select all prime numbers:",
            [
                {"answer": "2", "correct": True, "order": 1},
                {"answer": "3", "correct": True, "order": 2},
                {"answer": "4", "correct": False, "order": 3},
                {"answer": "5", "correct": True, "order": 4},
            ],
            assessment_id="2134567890abcdef1234567890abcdef",
        )

        item3 = self._create_assessment_item(
            exercises.INPUT_QUESTION,
            "What is the length in meters of the bar in the capital of France?",
            [{"answer": "1", "order": 1}],
            assessment_id="2314567890abcdef1234567890abcdef",
        )

        item4, _ = self._create_perseus_item()

        # Create the exercise data
        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 3,
            "m": 2,
            "all_assessment_items": [
                item1.assessment_id,
                item2.assessment_id,
                item3.assessment_id,
                item4.assessment_id,
            ],
            "assessment_mapping": {
                item1.assessment_id: exercises.SINGLE_SELECTION,
                item2.assessment_id: exercises.MULTIPLE_SELECTION,
                item3.assessment_id: exercises.INPUT_QUESTION,
                item4.assessment_id: exercises.PERSEUS_QUESTION,
            },
        }

        # Create the Perseus exercise
        self._create_perseus_zip(exercise_data)

        # Verify that a file was created
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.EXERCISE)

        # Validate the zip file
        zip_file, parsed_data = self._validate_perseus_zip(exercise_file)

        # Check that all question files are included
        self.assertIn(f"{item1.assessment_id}.json", zip_file.namelist())
        self.assertIn(f"{item2.assessment_id}.json", zip_file.namelist())
        self.assertIn(f"{item3.assessment_id}.json", zip_file.namelist())
        self.assertIn(f"{item4.assessment_id}.json", zip_file.namelist())

        # Verify the exercise data
        self.assertEqual(len(parsed_data["all_assessment_items"]), 4)
        self.assertEqual(
            parsed_data["assessment_mapping"][item1.assessment_id],
            exercises.SINGLE_SELECTION,
        )
        self.assertEqual(
            parsed_data["assessment_mapping"][item2.assessment_id],
            exercises.MULTIPLE_SELECTION,
        )
        self.assertEqual(
            parsed_data["assessment_mapping"][item3.assessment_id],
            exercises.INPUT_QUESTION,
        )
        self.assertEqual(
            parsed_data["assessment_mapping"][item4.assessment_id],
            exercises.PERSEUS_QUESTION,
        )

        # Check specifics of each question type
        item1_json = json.loads(
            zip_file.read(f"{item1.assessment_id}.json").decode("utf-8")
        )
        self.assertIn("What is 2+2?", item1_json["question"]["content"])
        self.assertFalse(
            item1_json["question"]["widgets"]["radio 1"]["options"]["multipleSelect"]
        )

        item2_json = json.loads(
            zip_file.read(f"{item2.assessment_id}.json").decode("utf-8")
        )
        self.assertIn("Select all prime numbers:", item2_json["question"]["content"])
        self.assertTrue(
            item2_json["question"]["widgets"]["radio 1"]["options"]["multipleSelect"]
        )

        item3_json = json.loads(
            zip_file.read(f"{item3.assessment_id}.json").decode("utf-8")
        )
        self.assertIn(
            "What is the length in meters of the bar in the capital of France?",
            item3_json["question"]["content"],
        )
        self.assertEqual(
            item3_json["question"]["widgets"]["numeric-input 1"]["options"]["answers"][
                0
            ]["value"],
            1,
        )
        # Hard code the generated checksum for the file for this test.
        # Only change this and the contents of this test if we have decided that
        # we are deliberately changing the archive generation algorithm for perseus files.
        self.assertEqual(exercise_file.checksum, "94de065d485e52d56c3032074044e7c3")

    def test_image_key_full_path_regression(self):
        """Regression test for image key containing full path in Perseus files.

        This test ensures that the 'images' object in Perseus JSON files uses the full path
        as the key (${IMG_PLACEHOLDER}/images/filename.ext) rather than just the filename.

        Bug: The image key in the 'images' object was being set to just the filename
        instead of the full path with IMG_PLACEHOLDER prefix.
        """
        # Create an image file
        image_file = fileobj_exercise_image()

        # Create a question with image that has dimensions (to trigger images object generation)
        image_url = exercises.CONTENT_STORAGE_FORMAT.format(image_file.filename())
        question_text = f"Identify the shape: ![shape]({image_url} =100x100)"
        item = self._create_assessment_item(
            exercises.SINGLE_SELECTION,
            question_text,
            [
                {"answer": "Circle", "correct": True, "order": 1},
                {"answer": "Square", "correct": False, "order": 2},
            ],
        )

        # Associate the image with the assessment item
        image_file.assessment_item = item
        image_file.save()

        # Create the exercise data
        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 1,
            "m": 1,
            "all_assessment_items": [item.assessment_id],
            "assessment_mapping": {item.assessment_id: exercises.SINGLE_SELECTION},
        }

        # Create the Perseus exercise
        self._create_perseus_zip(exercise_data)

        # Verify that a file was created
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.EXERCISE)

        # Validate the zip file
        zip_file, _ = self._validate_perseus_zip(exercise_file)

        # Get the Perseus item JSON content
        item_json = json.loads(
            zip_file.read(f"{item.assessment_id}.json").decode("utf-8")
        )

        # The critical regression check: images object keys should contain full path
        question_images = item_json["question"]["images"]

        # Should have exactly one image entry
        self.assertEqual(
            len(question_images),
            1,
            f"Expected 1 image in images object, got {len(question_images)}: {list(question_images.keys())}",
        )

        # Get the image key from the images object
        image_key = list(question_images.keys())[0]

        # The key should be the full path, not just the filename
        expected_full_path = (
            f"${exercises.IMG_PLACEHOLDER}/images/{image_file.filename()}"
        )
        self.assertEqual(
            image_key,
            expected_full_path,
            f"Image key should be '{expected_full_path}' but got: '{image_key}'",
        )

        # Verify the image has the expected dimensions
        image_data = question_images[image_key]
        self.assertEqual(image_data["width"], 100)
        self.assertEqual(image_data["height"], 100)

    def _test_image_resizing_in_field(self, field_type):
        """
        Helper method to test image resizing in different fields (question, answer, hint)

        Args:
            field_type: 'question', 'answer', or 'hint'
        """
        # Create a base image file
        base_image = fileobj_exercise_image(size=(400, 300), color="blue")
        base_image_url = exercises.CONTENT_STORAGE_FORMAT.format(base_image.filename())

        # Create scenarios for each field type
        if field_type == "question":
            # For questions, test multiple sizes of the same image
            question_text = (
                f"First resized image: ![shape1]({base_image_url} =200x150)\n"
                f"Second resized image (same): ![shape2]({base_image_url} =200x150)\n"
                f"Third resized image (different): ![shape3]({base_image_url} =100x75)"
            )
            answers = [{"answer": "Answer A", "correct": True, "order": 1}]
            hints = [{"hint": "Hint text", "order": 1}]

        elif field_type == "answer":
            # For answers, test across multiple answer options
            question_text = "Select the correct description:"
            answers = [
                {
                    "answer": f"This is a blue rectangle ![shape1]({base_image_url} =200x150)",
                    "correct": True,
                    "order": 1,
                },
                {
                    "answer": f"This is a big blue rectangle ![shape2]({base_image_url} =200x150)",
                    "correct": False,
                    "order": 2,
                },
                {
                    "answer": f"This is a small blue rectangle ![shape3]({base_image_url} =100x75)",
                    "correct": False,
                    "order": 3,
                },
            ]
            hints = [{"hint": "Hint text", "order": 1}]

        else:  # hint
            # For hints, test across multiple hints
            question_text = "What shape is this?"
            answers = [{"answer": "Rectangle", "correct": True, "order": 1}]
            hints = [
                {
                    "hint": f"Look at the proportions ![shape1]({base_image_url} =200x150)",
                    "order": 1,
                },
                {
                    "hint": f"It has four sides ![shape2]({base_image_url} =200x150)",
                    "order": 2,
                },
                {
                    "hint": f"It's a small rectangle ![shape3]({base_image_url} =100x75)",
                    "order": 3,
                },
            ]

        # Create the assessment item
        item_type = exercises.SINGLE_SELECTION

        item = self._create_assessment_item(item_type, question_text, answers, hints)

        # Associate the image with the assessment item
        base_image.assessment_item = item
        base_image.save()

        # Create exercise data
        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 2,
            "m": 1,
            "all_assessment_items": [item.assessment_id],
            "assessment_mapping": {item.assessment_id: item_type},
        }

        # Create the Perseus exercise
        self._create_perseus_zip(exercise_data)

        # Get the exercise file
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.EXERCISE)

        # Validate the zip file
        zip_file, _ = self._validate_perseus_zip(exercise_file)

        # Get all image files in the zip
        image_files = [
            name for name in zip_file.namelist() if name.startswith("images/")
        ]

        # Verify we have exactly 2 image files (one for each unique size)
        # We should have one at 200x150 and one at 100x75
        self.assertEqual(
            len(image_files),
            2,
            f"Expected 2 resized images, found {len(image_files)}: {image_files}",
        )

        # Load the item JSON to check image references
        item_json = json.loads(
            zip_file.read(f"{item.assessment_id}.json").decode("utf-8")
        )

        # Determine where to look for the content based on field type
        if field_type == "question":
            content = item_json["question"]["content"]
        elif field_type == "answer":
            answer_widgets = item_json["question"]["widgets"]
            radio_widget = answer_widgets.get("radio 1") or answer_widgets.get(
                "checkbox 1"
            )
            content = "".join(
                choice["content"] for choice in radio_widget["options"]["choices"]
            )
        else:  # hint
            content = "".join(hint["content"] for hint in item_json["hints"])

        # Extract image filenames from the content using regex
        pattern = r"images/([a-f0-9]+\.(png|jpg|jpeg|gif))"
        matches = re.findall(pattern, content)

        # Get unique image filenames
        unique_image_files = set(match[0] for match in matches)

        # Check if we have references to both resized versions
        self.assertEqual(
            len(unique_image_files),
            2,
            f"Expected 2 unique image references, found {len(unique_image_files)}",
        )

        # The original image should not be present unless it was referenced without resizing
        original_image_name = f"images/{base_image.filename()}"
        self.assertNotIn(
            original_image_name,
            zip_file.namelist(),
            "Original image should not be included when only resized versions are used",
        )

        # Verify that the same dimensions use the same resized image
        if field_type == "question":
            # Extract the first two image references (they should be the same)
            first_image_refs = re.findall(
                pattern, content.split("Second resized image")[0]
            )
            second_image_refs = re.findall(
                pattern,
                content.split("Second resized image")[1].split("Third resized image")[
                    0
                ],
            )

            self.assertEqual(
                first_image_refs[0][0],
                second_image_refs[0][0],
                "Same-sized images should reference the same file",
            )

        # Check that the images in the zip have different filesizes
        image_sizes = []
        for image_file in image_files:
            image_sizes.append(len(zip_file.read(image_file)))

        # Images with different dimensions should have different sizes
        self.assertNotEqual(
            image_sizes[0],
            image_sizes[1],
            "Different sized images should have different file sizes",
        )

        # Verify that the dimensions have been stripped from the markdown
        for file_name in unique_image_files:
            # Because we can't predict the set ordering, just confirm that
            # neither dimension descriptor is applied.
            first_file = f"{file_name} =200x150"
            self.assertNotIn(first_file, content)
            second_file = f"{file_name} =100x75"
            self.assertNotIn(second_file, content)

    def test_image_resizing_in_question(self):
        """Test image resizing functionality in question content"""
        self._test_image_resizing_in_field("question")

    def test_image_resizing_in_answer(self):
        """Test image resizing functionality in answer content"""
        self._test_image_resizing_in_field("answer")

    def test_image_resizing_in_hint(self):
        """Test image resizing functionality in hint content"""
        self._test_image_resizing_in_field("hint")

    def _publish_sized_image(self, content, ext, width, height):
        image_file = create_studio_file(
            content, preset=format_presets.EXERCISE_IMAGE, ext=ext
        )["db_file"]
        image_url = exercises.CONTENT_STORAGE_FORMAT.format(image_file.filename())
        item = self._create_assessment_item(
            exercises.SINGLE_SELECTION,
            f"![shape]({image_url} ={width}x{height})",
            [{"answer": "Answer A", "correct": True, "order": 1}],
        )
        image_file.assessment_item = item
        image_file.save()

        self._create_perseus_zip(
            {
                "mastery_model": exercises.M_OF_N,
                "randomize": True,
                "n": 1,
                "m": 1,
                "all_assessment_items": [item.assessment_id],
                "assessment_mapping": {item.assessment_id: exercises.SINGLE_SELECTION},
            }
        )

        exercise_file = self.exercise_node.files.get(preset_id=format_presets.EXERCISE)
        zip_file, _ = self._validate_perseus_zip(exercise_file)
        image_files = sorted(
            name for name in zip_file.namelist() if name.startswith("images/")
        )
        return zip_file, image_file.filename(), image_files

    def test_sized_animated_gif_is_resized_with_its_frames(self):
        zip_file, filename, (image,) = self._publish_sized_image(
            _animated_gif_bytes(duration=[100, 200, 300], loop=3), "gif", 60, 45
        )
        self.assertNotEqual(image, f"images/{filename}")
        content = zip_file.read(image)
        _assert_animated_60x45(self, content)
        with Image.open(BytesIO(content)) as f:
            durations = [frame.info["duration"] for frame in ImageSequence.Iterator(f)]
            self.assertEqual(durations, [100, 200, 300])
            self.assertEqual(f.info["loop"], 3)

    def test_sized_animated_gif_clears_each_frame_before_the_next(self):
        zip_file, _, (image,) = self._publish_sized_image(
            _moving_block_gif_bytes(), "gif", 60, 45
        )
        self.assertEqual(_red_thirds(zip_file.read(image)), ["R..", ".R.", "..R"])

    def test_sized_animated_gif_resamples_every_frame_alike(self):
        zip_file, _, (image,) = self._publish_sized_image(
            _dotted_gif_bytes(), "gif", 200, 150
        )
        with Image.open(BytesIO(zip_file.read(image))) as f:
            dots = []
            for index in range(f.n_frames):
                f.seek(index)
                dots.append(f.convert("RGB").crop((0, 0, 200, 120)).tobytes())
        self.assertEqual(dots[0], dots[1])

    def test_sized_animated_png_keeps_each_frame(self):
        # A red block moves along the bottom of a blue background and back
        frames = []
        for left in (0, 40, 80, 40):
            frame = Image.new("RGBA", (120, 90), "blue")
            frame.paste("red", (left, 60, left + 40, 90))
            frames.append(frame)
        buffer = BytesIO()
        frames[0].save(
            buffer,
            "PNG",
            save_all=True,
            append_images=frames[1:],
            duration=[100, 200, 300, 400],
        )
        zip_file, _, (image,) = self._publish_sized_image(
            buffer.getvalue(), "png", 60, 45
        )
        with Image.open(BytesIO(zip_file.read(image))) as f:
            durations = []
            tops = []
            for index in range(f.n_frames):
                f.seek(index)
                f.load()
                durations.append(f.info["duration"])
                tops.append(f.convert("RGBA").getpixel((30, 5)))
        self.assertEqual(durations, [100, 200, 300, 400])
        self.assertEqual(tops, [(0, 0, 255, 255)] * 4)

    def test_sized_transparent_animated_png_leaves_no_trail(self):
        # A green block moves across a transparent background
        frames = []
        for left in (0, 50, 100, 150):
            frame = Image.new("RGBA", (200, 150), (0, 0, 0, 0))
            frame.paste((0, 255, 0, 255), (left, 0, left + 50, 150))
            frames.append(frame)
        buffer = BytesIO()
        frames[0].save(
            buffer,
            "PNG",
            save_all=True,
            append_images=frames[1:],
            duration=100,
            disposal=PngImagePlugin.Disposal.OP_BACKGROUND,
            blend=PngImagePlugin.Blend.OP_OVER,
        )
        zip_file, _, (image,) = self._publish_sized_image(
            buffer.getvalue(), "png", 100, 75
        )
        with Image.open(BytesIO(zip_file.read(image))) as f:
            first_quarter_alphas = []
            for index in range(f.n_frames):
                f.seek(index)
                first_quarter_alphas.append(f.convert("RGBA").getpixel((12, 37))[3])
        self.assertEqual(first_quarter_alphas, [255, 0, 0, 0])

    def test_sized_exif_rotated_photo_is_resized_upright(self):
        zip_file, filename, (image,) = self._publish_sized_image(
            _exif_rotated_jpeg_bytes(), "jpg", 150, 200
        )
        self.assertNotEqual(image, f"images/{filename}")
        _assert_upright_150x200(self, zip_file.read(image))

    def test_sized_photo_with_truncated_exif_is_resized(self):
        zip_file, filename, (image,) = self._publish_sized_image(
            _jpeg_with_exif(b"II"), "jpg", 200, 150
        )
        self.assertNotEqual(image, f"images/{filename}")
        with Image.open(BytesIO(zip_file.read(image))) as f:
            self.assertEqual(f.size, (200, 150))

    def test_sized_rotated_photo_with_mistyped_exif_tag_is_resized(self):
        # Orientation 6, then tag 0x0121, a LONG, stored as ASCII "Cam"
        tiff = (
            b"II*\x00\x08\x00\x00\x00\x02\x00"
            + struct.pack("<HHIHH", 0x0112, 3, 1, 6, 0)
            + struct.pack("<HHI", 0x0121, 2, 4)
            + b"Cam\x00\x00\x00\x00\x00"
        )
        zip_file, filename, (image,) = self._publish_sized_image(
            _jpeg_with_exif(tiff), "jpg", 150, 200
        )
        self.assertNotEqual(image, f"images/{filename}")
        with Image.open(BytesIO(zip_file.read(image))) as f:
            self.assertEqual(f.size, (150, 200))

    def test_sized_mpo_photo_is_resized_upright(self):
        zip_file, filename, (image,) = self._publish_sized_image(
            _mpo_bytes(), "jpg", 150, 200
        )
        self.assertNotEqual(image, f"images/{filename}")
        _assert_upright_150x200(self, zip_file.read(image))

    def test_animated_gif_at_its_natural_size_ships_original(self):
        _, filename, image_files = self._publish_sized_image(
            _animated_gif_bytes(), "gif", 120, 90
        )
        self.assertEqual(image_files, [f"images/{filename}"])

    def test_animated_gif_sized_down_from_past_the_pixel_budget_is_resized(self):
        zip_file, filename, (image,) = self._publish_sized_image(
            # Frames past the resized pixel budget, yet a small file
            _animated_gif_bytes((2600, 2600)),
            "gif",
            400,
            300,
        )
        self.assertNotEqual(image, f"images/{filename}")
        with Image.open(BytesIO(zip_file.read(image))) as f:
            self.assertEqual((f.size, f.n_frames), ((400, 300), 3))

    def test_animated_gif_sized_past_the_pixel_budget_ships_original(self):
        original = _animated_gif_bytes()
        zip_file, filename, image_files = self._publish_sized_image(
            original, "gif", 3000, 3000
        )
        self.assertEqual(image_files, [f"images/{filename}"])
        self.assertEqual(zip_file.read(image_files[0]), original)

    @mock.patch(
        "contentcuration.utils.assessment.base.MAX_DECODED_ANIMATION_PIXELS", 30_000
    )
    def test_animated_gif_past_the_decode_budget_ships_original(self):
        # Three 120x90 frames decode 32,400 pixels
        original = _animated_gif_bytes()
        zip_file, filename, image_files = self._publish_sized_image(
            original, "gif", 60, 45
        )
        self.assertEqual(image_files, [f"images/{filename}"])
        self.assertEqual(zip_file.read(image_files[0]), original)

    def test_sized_jpeg_at_its_own_size_ships_the_smaller_re_encode(self):
        original = _noisy_jpeg_bytes()
        zip_file, filename, (image,) = self._publish_sized_image(
            original, "jpg", 400, 300
        )
        self.assertNotEqual(image, f"images/{filename}")
        self.assertLess(len(zip_file.read(image)), len(original))

    def test_sized_jpeg_at_its_own_size_ships_original_when_re_encode_is_larger(
        self,
    ):
        original = _noisy_jpeg_bytes(quality=30)
        zip_file, filename, image_files = self._publish_sized_image(
            original, "jpg", 400, 300
        )
        self.assertEqual(image_files, [f"images/{filename}"])
        self.assertEqual(zip_file.read(image_files[0]), original)

    def test_sized_jpeg_keeps_its_colour_profile(self):
        icc_profile = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
        zip_file, _, (image,) = self._publish_sized_image(
            _noisy_jpeg_bytes(icc_profile=icc_profile), "jpg", 200, 150
        )
        with Image.open(BytesIO(zip_file.read(image))) as f:
            self.assertEqual(f.info.get("icc_profile"), icc_profile)

    def test_sized_transparent_static_gif_keeps_its_transparency(self):
        # A red block on a transparent background
        image = Image.new("P", (400, 300), 0)
        image.putpalette([0, 0, 0, 255, 0, 0])
        image.paste(1, (100, 75, 300, 225))
        buffer = BytesIO()
        image.save(buffer, "GIF", transparency=0)
        zip_file, _, (image,) = self._publish_sized_image(
            buffer.getvalue(), "gif", 200, 150
        )
        with Image.open(BytesIO(zip_file.read(image))) as f:
            f = f.convert("RGBA")
            self.assertEqual(f.getpixel((0, 0))[3], 0)
            self.assertEqual(f.getpixel((100, 75)), (255, 0, 0, 255))

    def test_image_with_same_resize_dimensions(self):
        """Test handling of multiple instances of the same image with the same resize dimensions"""
        # Create a base image file
        base_image = fileobj_exercise_image(size=(400, 300), color="green")
        base_image_url = exercises.CONTENT_STORAGE_FORMAT.format(base_image.filename())

        # Create a question with multiple references to the same image with same dimensions
        question_text = (
            f"First image: ![shape1]({base_image_url} =200x150)\n"
            f"Second image: ![shape2]({base_image_url} =200x150)\n"
            f"Third image: ![shape3]({base_image_url} =200x150)"
        )

        # Create the assessment item
        item = self._create_assessment_item(
            exercises.SINGLE_SELECTION,
            question_text,
            [{"answer": "Answer", "correct": True, "order": 1}],
        )

        # Associate the image with the assessment item
        base_image.assessment_item = item
        base_image.save()

        # Create exercise data
        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 1,
            "m": 1,
            "all_assessment_items": [item.assessment_id],
            "assessment_mapping": {item.assessment_id: exercises.SINGLE_SELECTION},
        }

        # Create the Perseus exercise
        self._create_perseus_zip(exercise_data)

        # Get the exercise file
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.EXERCISE)

        # Validate the zip file
        zip_file, _ = self._validate_perseus_zip(exercise_file)

        # Get all image files in the zip
        image_files = [
            name for name in zip_file.namelist() if name.startswith("images/")
        ]

        # Verify we have exactly 1 image file (all references are to the same size)
        self.assertEqual(
            len(image_files),
            1,
            f"Expected 1 resized image, found {len(image_files)}: {image_files}",
        )

        # Check that all three references point to the same image file
        item_json = json.loads(
            zip_file.read(f"{item.assessment_id}.json").decode("utf-8")
        )
        content = item_json["question"]["content"]

        # Extract image filenames from the content
        pattern = r"images/([a-f0-9]+\.(png|jpg|jpeg|gif))"
        matches = re.findall(pattern, content)

        # All matches should reference the same file
        self.assertEqual(len(matches), 3, "Expected 3 image references")
        self.assertEqual(
            matches[0][0],
            matches[1][0],
            "First and second image references should match",
        )
        self.assertEqual(
            matches[1][0],
            matches[2][0],
            "Second and third image references should match",
        )

    def test_image_with_similar_dimensions(self):
        """Test handling of image resizing with similar but not identical dimensions"""
        # Create a base image file
        base_image = fileobj_exercise_image(size=(400, 300), color="red")
        base_image_url = exercises.CONTENT_STORAGE_FORMAT.format(base_image.filename())

        # Create a question with images that have very similar dimensions
        # The code has logic to use the same image if dimensions are within 1% of each other
        question_text = (
            f"First image: ![shape1]({base_image_url} =200x150)\n"
            f"Second image (0.5% larger): ![shape2]({base_image_url} =201x151)\n"  # Within 1% threshold
            f"Third image (1.5% larger): ![shape3]({base_image_url} =203x152)"  # Outside 1% threshold
        )

        # Create the assessment item
        item = self._create_assessment_item(
            exercises.SINGLE_SELECTION,
            question_text,
            [{"answer": "Answer", "correct": True, "order": 1}],
        )

        # Associate the image with the assessment item
        base_image.assessment_item = item
        base_image.save()

        # Create exercise data
        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 1,
            "m": 1,
            "all_assessment_items": [item.assessment_id],
            "assessment_mapping": {item.assessment_id: exercises.SINGLE_SELECTION},
        }

        # Create the Perseus exercise
        self._create_perseus_zip(exercise_data)

        # Get the exercise file
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.EXERCISE)

        # Validate the zip file
        zip_file, _ = self._validate_perseus_zip(exercise_file)

        # Get all image files in the zip
        image_files = [
            name for name in zip_file.namelist() if name.startswith("images/")
        ]

        # Verify we have exactly 2 image files (200x150/201x151 should share one file, 203x152 gets its own)
        self.assertEqual(
            len(image_files),
            2,
            f"Expected 2 resized images, found {len(image_files)}: {image_files}",
        )

        # Check the image references in the content
        item_json = json.loads(
            zip_file.read(f"{item.assessment_id}.json").decode("utf-8")
        )
        content = item_json["question"]["content"]

        # Extract image filenames from the content
        pattern = r"images/([a-f0-9]+\.(png|jpg|jpeg|gif))"
        matches = re.findall(pattern, content)

        # First and second should match (within 1% threshold)
        # Third should be different (outside threshold)
        first_image = matches[0][0]
        second_image = matches[1][0]
        third_image = matches[2][0]

        self.assertEqual(
            first_image,
            second_image,
            "Images with dimensions within 1% threshold should use the same file",
        )
        self.assertNotEqual(
            first_image,
            third_image,
            "Images with dimensions outside 1% threshold should use different files",
        )

    def test_image_with_zero_width(self):
        # Create a base image file
        base_image = fileobj_exercise_image(size=(400, 300), color="red")
        base_image_url = exercises.CONTENT_STORAGE_FORMAT.format(base_image.filename())

        # Create a question with images that have very similar dimensions
        # The code has logic to use the same image if dimensions are within 1% of each other
        question_text = (
            f"First image: ![shape1]({base_image_url} =0x150)\n"
            f"Second image: ![shape2]({base_image_url} =200x151)"
        )

        # Create the assessment item
        item = self._create_assessment_item(
            exercises.SINGLE_SELECTION,
            question_text,
            [{"answer": "Answer", "correct": True, "order": 1}],
        )

        # Associate the image with the assessment item
        base_image.assessment_item = item
        base_image.save()

        # Create exercise data
        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 1,
            "m": 1,
            "all_assessment_items": [item.assessment_id],
            "assessment_mapping": {item.assessment_id: exercises.SINGLE_SELECTION},
        }

        # Create the Perseus exercise
        self._create_perseus_zip(exercise_data)

        # Get the exercise file
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.EXERCISE)

        # Validate the zip file
        zip_file, _ = self._validate_perseus_zip(exercise_file)

        # Get all image files in the zip
        image_files = [
            name for name in zip_file.namelist() if name.startswith("images/")
        ]

        # Verify we have exactly 1 image file
        self.assertEqual(
            len(image_files),
            1,
            f"Expected 1 resized images, found {len(image_files)}: {image_files}",
        )

    def test_image_resize_failure_uses_original(self):
        bad_image = _create_unresizable_image()
        bad_image_url = exercises.CONTENT_STORAGE_FORMAT.format(bad_image.filename())
        item = self._create_assessment_item(
            exercises.SINGLE_SELECTION,
            f"Question: ![x]({bad_image_url} =60x45)",
            [
                {
                    "answer": f"![y]({bad_image_url} =30x20)",
                    "correct": True,
                    "order": 1,
                }
            ],
        )
        bad_image.assessment_item = item
        bad_image.save()

        self._create_perseus_zip(
            {
                "mastery_model": exercises.M_OF_N,
                "randomize": True,
                "n": 1,
                "m": 1,
                "all_assessment_items": [item.assessment_id],
                "assessment_mapping": {item.assessment_id: exercises.SINGLE_SELECTION},
            }
        )

        exercise_file = self.exercise_node.files.get(preset_id=format_presets.EXERCISE)
        zip_file, _ = self._validate_perseus_zip(exercise_file)

        image_path = f"images/{bad_image.filename()}"
        self.assertEqual(
            [name for name in zip_file.namelist() if name.startswith("images/")],
            [image_path],
        )
        self.assertEqual(zip_file.read(image_path), UNRESIZABLE_IMAGE_BYTES)
        item_json = json.loads(
            zip_file.read(f"{item.assessment_id}.json").decode("utf-8")
        )
        self.assertIn(
            f"${exercises.IMG_PLACEHOLDER}/{image_path}",
            item_json["question"]["content"],
        )


class TestQTIExerciseCreation(StudioTestCase):
    """
    Tests for the QTI exercise generator which handles QTI format exercise file generation.

    These tests verify that the function correctly packages assessment items
    into a valid QTI Content Package with IMS manifest and individual item XML files.
    """

    maxDiff = None

    NATIVE_ITEM_XML = _item_xml(
        "native_item_1",
        "Native Item",
        '<qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="identifier">'
        "<qti-correct-response><qti-value>choice_0</qti-value></qti-correct-response>"
        "</qti-response-declaration>",
        '<qti-choice-interaction response-identifier="RESPONSE" max-choices="1" min-choices="0" '
        'orientation="vertical"><qti-prompt>Pick one. '
        '<img src="{checksum}.{ext}" alt="diagram" /></qti-prompt>'
        '<qti-simple-choice identifier="choice_0" show-hide="show" fixed="false">A</qti-simple-choice>'
        '<qti-simple-choice identifier="choice_1" show-hide="show" fixed="false">B</qti-simple-choice>'
        "</qti-choice-interaction>",
    )

    TWO_SIZE_IMGS = (
        '<img src="{filename}" alt="a" width="200" height="150" />'
        '<img src="{filename}" alt="b" width="200" height="150" />'
        '<img src="{filename}" alt="c" width="100" height="75" />'
    )

    def setUp(self):
        self.setUpBase()

        # Create an exercise node
        self.exercise_node = ContentNode.objects.create(
            title="Test QTI Exercise",
            node_id="1234567890abcdef1234567890abcded",
            content_id="fedcba0987654321fedcba0987654321",
            kind_id=content_kinds.EXERCISE,
            parent=self.channel.main_tree,
            extra_fields=json.dumps(
                {
                    "randomize": True,
                    "options": {
                        "completion_criteria": {
                            "model": "mastery",
                            "threshold": {
                                "mastery_model": exercises.M_OF_N,
                                "m": 3,
                                "n": 5,
                            },
                        }
                    },
                }
            ),
        )

    def _create_assessment_item(
        self, item_type, question_text, answers, hints=None, assessment_id=None
    ):
        """Helper to create assessment items with the right structure"""
        if hints is None:
            hints = [{"hint": "This is a hint", "order": 1}]

        item = AssessmentItem.objects.create(
            contentnode=self.exercise_node,
            assessment_id=assessment_id or uuid4().hex,
            type=item_type,
            question=question_text,
            answers=json.dumps(answers),
            hints=json.dumps(hints),
            raw_data="{}",
            order=len(self.exercise_node.assessment_items.all()) + 1,
            randomize=True,
        )
        return item

    def _create_native_qti_item(self, raw_data, assessment_id=None):
        """Helper to create a native type=QTI assessment item with the given raw_data."""
        return AssessmentItem.objects.create(
            contentnode=self.exercise_node,
            assessment_id=assessment_id or uuid4().hex,
            type=exercises.QTI,
            question="",
            answers="[]",
            hints="[]",
            raw_data=raw_data,
            order=len(self.exercise_node.assessment_items.all()) + 1,
            randomize=False,
        )

    def _create_qti_zip(self, exercise_data):
        """Create QTI exercise zip using the generator"""
        generator = QTIExerciseGenerator(
            self.exercise_node,
            exercise_data,
            self.channel.id,
            "en-US",
            user_id=self.user.id,
        )
        return generator.create_exercise_archive()

    def _create_perseus_zip(self, exercise_data):
        """Create Perseus exercise zip using the generator"""
        generator = PerseusExerciseGenerator(
            self.exercise_node,
            exercise_data,
            self.channel.id,
            "en-US",
            user_id=self.user.id,
        )
        return generator.create_exercise_archive()

    def _validate_qti_zip_structure(self, exercise_file):
        """Helper to validate basic structure of the QTI Content Package"""
        # Use Django's storage backend to read the file
        with storage.open(exercise_file.file_on_disk.name, "rb") as f:
            zip_data = f.read()

        zip_file = zipfile.ZipFile(BytesIO(zip_data))

        # Check that the imsmanifest.xml file exists
        assert (
            "imsmanifest.xml" in zip_file.namelist()
        ), "imsmanifest.xml not found in zip file"

        return zip_file

    def test_basic_qti_exercise_creation(self):
        """Test the basic creation of a QTI exercise with a single question"""
        # Create a simple multiple choice question with 32-char hex ID
        assessment_id = "1234567890abcdef1234567890abcdef"
        item = self._create_assessment_item(
            exercises.SINGLE_SELECTION,
            "What is 2+2?",
            [
                {"answer": "4", "correct": True, "order": 1},
                {"answer": "3", "correct": False, "order": 2},
                {"answer": "5", "correct": False, "order": 3},
            ],
            assessment_id=assessment_id,
        )

        # Create the exercise data structure
        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 5,
            "m": 3,
            "all_assessment_items": [item.assessment_id],
            "assessment_mapping": {item.assessment_id: exercises.SINGLE_SELECTION},
        }

        # Call the function to create the QTI exercise
        self._create_qti_zip(exercise_data)

        # Verify that a file was created for the node
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.QTI_ZIP)
        self.assertIsNotNone(exercise_file)
        self.assertEqual(exercise_file.file_format_id, "zip")

        # Validate the contents of the zip file
        zip_file = self._validate_qti_zip_structure(exercise_file)

        # Check that the assessment item XML file exists
        # (per-type conversion output is covered by tests/utils/qti/test_convert.py)
        expected_item_file = "items/KEjRWeJCrze8SNFZ4kKvN7w.xml"
        self.assertIn(expected_item_file, zip_file.namelist())

        # Get the actual IMS manifest content
        actual_manifest_xml = zip_file.read("imsmanifest.xml").decode("utf-8")

        # Expected IMS manifest XML content
        expected_manifest_xml = """<?xml version="1.0" encoding="UTF-8"?>
<manifest xmlns="http://www.imsglobal.org/xsd/qti/qtiv3p0/imscp_v1p2" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.imsglobal.org/xsd/qti/qtiv3p0/imscp_v1p2 https://purl.imsglobal.org/spec/qti/v3p0/schema/xsd/imsqtiv3p0_imscpv1p2_v1p0.xsd" identifier="K_ty6CYdlQyH-3LoJh2VDIQ" version="1.0">
    <metadata>
        <schema>QTI Package</schema>
        <schemaversion>3.0.0</schemaversion>
    </metadata>
    <organizations />
    <resources>
        <resource identifier="KEjRWeJCrze8SNFZ4kKvN7w" type="imsqti_item_xmlv3p0" href="items/KEjRWeJCrze8SNFZ4kKvN7w.xml">
            <file href="items/KEjRWeJCrze8SNFZ4kKvN7w.xml" />
        </resource>
    </resources>
</manifest>"""

        # Compare normalized XML
        self.assertEqual(
            _normalize_xml(expected_manifest_xml),
            _normalize_xml(actual_manifest_xml),
        )

    def _render_single_item_xml(self, assessment_id, hints):
        """Package a single-question QTI exercise and return that item's XML."""
        item = self._create_assessment_item(
            exercises.SINGLE_SELECTION,
            "What is 2+2?",
            [
                {"answer": "4", "correct": True, "order": 1},
                {"answer": "3", "correct": False, "order": 2},
            ],
            hints=hints,
            assessment_id=assessment_id,
        )
        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 5,
            "m": 3,
            "all_assessment_items": [item.assessment_id],
            "assessment_mapping": {item.assessment_id: exercises.SINGLE_SELECTION},
        }
        self._create_qti_zip(exercise_data)
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.QTI_ZIP)
        zip_file = self._validate_qti_zip_structure(exercise_file)
        return zip_file.read(f"items/{hex_to_qti_id(assessment_id)}.xml").decode(
            "utf-8"
        )

    def test_qti_exercise_with_hints_produces_catalog_info(self):
        item_xml = self._render_single_item_xml(
            "1234567890abcdef1234567890abcdef",
            [
                {"hint": "Think about pairs.", "order": 1},
                {"hint": "It's 4.", "order": 2},
            ],
        )
        self.assertEqual(item_xml.count('support="ext:kolibri-hint"'), 2)
        self.assertLess(item_xml.index("Think about pairs."), item_xml.index("It's 4."))

    def test_qti_exercise_without_hints_produces_no_catalog_info(self):
        item_xml = self._render_single_item_xml("abcdef1234567890abcdef1234567890", [])
        self.assertNotIn("<qti-catalog-info", item_xml)

    def test_perseus_custom_interaction_embedded_with_native_qti(self):
        """A node mixing a native QTI item and a raw Perseus question yields one
        QTI package: the native item, plus the Perseus question wrapped as a
        ``qti-custom-interaction`` with its JSON and image packaged and declared."""
        native_id = "1234567890abcdef1234567890abcdef"
        native_item = self._create_native_qti_item(
            VALID_CHOICE_ITEM, assessment_id=native_id
        )

        image_file = fileobj_exercise_image()
        image_url = exercises.CONTENT_STORAGE_FORMAT.format(image_file.filename())
        perseus_id = "aaaa1111bbbb2222cccc3333dddd4444"
        perseus_item = AssessmentItem.objects.create(
            contentnode=self.exercise_node,
            assessment_id=perseus_id,
            type=exercises.PERSEUS_QUESTION,
            raw_data=json.dumps(
                {"question": {"content": f"See ![shape]({image_url})", "images": {}}},
                ensure_ascii=False,
            ),
            order=2,
            randomize=False,
        )
        image_file.assessment_item = perseus_item
        image_file.save()

        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 1,
            "m": 1,
            "all_assessment_items": [
                native_item.assessment_id,
                perseus_item.assessment_id,
            ],
            "assessment_mapping": {
                native_item.assessment_id: exercises.QTI,
                perseus_item.assessment_id: exercises.PERSEUS_QUESTION,
            },
        }

        self._create_qti_zip(exercise_data)
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.QTI_ZIP)
        zip_file = self._validate_qti_zip_structure(exercise_file)

        namelist = zip_file.namelist()
        perseus_item_path = f"items/{hex_to_qti_id(perseus_id)}.xml"
        perseus_json_path = f"perseus/{perseus_id}.json"
        image_path = f"perseus/images/{image_file.filename()}"

        # Native QTI item and the Perseus wrapper item both present.
        self.assertIn("items/item_1.xml", namelist)
        self.assertIn(perseus_item_path, namelist)
        # Perseus JSON and its image packaged.
        self.assertIn(perseus_json_path, namelist)
        self.assertIn(image_path, namelist)

        # The wrapper item validates and references the Perseus JSON.
        wrapper_xml = zip_file.read(perseus_item_path).decode("utf-8")
        self.assertTrue(validate_qti_item(wrapper_xml.encode("utf-8")).is_valid)
        parsed = parse_qti_xml(wrapper_xml.encode("utf-8"))
        custom = parsed.getroot().iter("{*}qti-custom-interaction")
        custom_el = next(custom)
        self.assertEqual(custom_el.get("data-type"), "perseus")
        self.assertEqual(custom_el.get("data-perseus-path"), perseus_json_path)

        # The Perseus JSON's image reference was rewritten to the packaged path.
        packaged_json = zip_file.read(perseus_json_path).decode("utf-8")
        self.assertIn(
            f"${exercises.IMG_PLACEHOLDER}/perseus/images/{image_file.filename()}",
            packaged_json,
        )

        # The manifest lists the JSON and image as files of the perseus resource.
        manifest_xml = zip_file.read("imsmanifest.xml").decode("utf-8")
        self.assertIn(f'<file href="{perseus_json_path}" />', manifest_xml)
        self.assertIn(f'<file href="{image_path}" />', manifest_xml)

    def test_exercise_with_image(self):
        """Test QTI exercise generation with images"""
        assessment_id = "1111aaaa2222bbbb3333cccc4444dddd"
        image_file = fileobj_exercise_image()

        # Create a question with image
        image_url = exercises.CONTENT_STORAGE_FORMAT.format(f"{image_file.filename()}")
        question_text = f"Identify the shape: ![shape]({image_url})"
        item = self._create_assessment_item(
            exercises.SINGLE_SELECTION,
            question_text,
            [
                {"answer": "Circle", "correct": True, "order": 1},
                {"answer": "Square", "correct": False, "order": 2},
            ],
            assessment_id=assessment_id,
        )

        # Associate the image with the assessment item
        image_file.assessment_item = item
        image_file.save()

        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 1,
            "m": 1,
            "all_assessment_items": [item.assessment_id],
            "assessment_mapping": {item.assessment_id: exercises.SINGLE_SELECTION},
        }

        self._create_qti_zip(exercise_data)
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.QTI_ZIP)
        zip_file = self._validate_qti_zip_structure(exercise_file)

        # Check that the image file was included in the zip
        image_path = f"items/images/{image_file.filename()}"
        self.assertIn(image_path, zip_file.namelist())

        # Get the actual manifest content
        actual_manifest_xml = zip_file.read("imsmanifest.xml").decode("utf-8")

        # Expected manifest should include the image file dependency
        expected_manifest_xml = f"""<?xml version="1.0" encoding="UTF-8"?>
<manifest xmlns="http://www.imsglobal.org/xsd/qti/qtiv3p0/imscp_v1p2" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.imsglobal.org/xsd/qti/qtiv3p0/imscp_v1p2 https://purl.imsglobal.org/spec/qti/v3p0/schema/xsd/imsqtiv3p0_imscpv1p2_v1p0.xsd" identifier="K_ty6CYdlQyH-3LoJh2VDIQ" version="1.0">
    <metadata>
        <schema>QTI Package</schema>
        <schemaversion>3.0.0</schemaversion>
    </metadata>
    <organizations />
    <resources>
        <resource identifier="KERGqqiIiu7szM8zMRETd3Q" type="imsqti_item_xmlv3p0" href="items/KERGqqiIiu7szM8zMRETd3Q.xml">
            <file href="items/KERGqqiIiu7szM8zMRETd3Q.xml" />
            <file href="images/{image_file.filename()}" />
        </resource>
    </resources>
</manifest>"""

        # Compare normalized XML
        self.assertEqual(
            _normalize_xml(expected_manifest_xml),
            _normalize_xml(actual_manifest_xml),
        )

        self.assertEqual(exercise_file.checksum, "8964d7eaa997b47b1e336040ae439bce")

    def test_image_resizing(self):
        # Create a base image file
        base_image = fileobj_exercise_image(size=(400, 300), color="blue")
        base_image_url = exercises.CONTENT_STORAGE_FORMAT.format(base_image.filename())

        # For questions, test multiple sizes of the same image
        question_text = (
            f"First resized image: ![shape1]({base_image_url} =200x150)\n\n"
            f"Second resized image (same): ![shape2]({base_image_url} =200x150)\n\n"
            f"Third resized image (different): ![shape3]({base_image_url} =100x75)"
        )
        answers = [{"answer": "Answer A", "correct": True, "order": 1}]
        hints = [{"hint": "Hint text", "order": 1}]

        # Create the assessment item
        item_type = exercises.SINGLE_SELECTION

        item = self._create_assessment_item(item_type, question_text, answers, hints)

        # Associate the image with the assessment item
        base_image.assessment_item = item
        base_image.save()

        # Create exercise data
        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 2,
            "m": 1,
            "all_assessment_items": [item.assessment_id],
            "assessment_mapping": {item.assessment_id: item_type},
        }

        # Create the Perseus exercise
        self._create_qti_zip(exercise_data)

        exercise_file = self.exercise_node.files.get(preset_id=format_presets.QTI_ZIP)
        zip_file = self._validate_qti_zip_structure(exercise_file)

        # Get all image files in the zip
        image_files = [
            name for name in zip_file.namelist() if name.startswith("items/images/")
        ]

        # Verify we have exactly 2 image files (one for each unique size)
        # We should have one at 200x150 and one at 100x75
        self.assertEqual(
            len(image_files),
            2,
            f"Expected 2 resized images, found {len(image_files)}: {image_files}",
        )

        # The original image should not be present unless it was referenced without resizing
        original_image_name = f"images/{base_image.filename()}"
        self.assertNotIn(
            original_image_name,
            zip_file.namelist(),
            "Original image should not be included when only resized versions are used",
        )

        qti_id = hex_to_qti_id(item.assessment_id)

        # Check the QTI XML for mathematical content conversion to MathML
        expected_item_file = f"items/{qti_id}.xml"
        actual_item_xml = zip_file.read(expected_item_file).decode("utf-8")

        # Expected QTI item XML content with MathML conversion
        expected_item_xml = f"""<?xml version="1.0" encoding="UTF-8"?>
        <qti-assessment-item xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.imsglobal.org/xsd/imsqtiasi_v3p0 https://purl.imsglobal.org/spec/qti/v3p0/schema/xsd/imsqti_asiv3p0p1_v1p0.xsd" identifier="{qti_id}" title="Test QTI Exercise 1" adaptive="false" time-dependent="false" xml:lang="en-US" tool-name="kolibri" tool-version="0.1">
        <qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="identifier">
        <qti-correct-response>
        <qti-value>choice_0</qti-value>
        </qti-correct-response>
        </qti-response-declaration>
        <qti-outcome-declaration identifier="SCORE" cardinality="single" base-type="float" />
        <qti-item-body>
        <qti-choice-interaction response-identifier="RESPONSE" shuffle="true" max-choices="1" min-choices="0" orientation="vertical">
        <qti-prompt>
            <p>First resized image: <img alt="shape1" src="images/b8f3062ca5795e39ff813958296b4884.jpg" width="200" height="150" /></p>
            <p>Second resized image (same): <img alt="shape2" src="images/b8f3062ca5795e39ff813958296b4884.jpg" width="200" height="150" /></p>
            <p>Third resized image (different): <img alt="shape3" src="images/abb0589d29a3852a5ebfd2726a832761.jpg" width="100" height="75" /></p>
        </qti-prompt>
        <qti-simple-choice identifier="choice_0" show-hide="show" fixed="false">
        <p>Answer A</p>
        </qti-simple-choice>
        </qti-choice-interaction>
        </qti-item-body>
        <qti-catalog-info>
        <qti-catalog id="kolibri-hints">
        <qti-card support="ext:kolibri-hint">
        <qti-html-content><p>Hint text</p></qti-html-content>
        </qti-card>
        </qti-catalog>
        </qti-catalog-info>
        <qti-response-processing template="https://purl.imsglobal.org/spec/qti/v3p0/rptemplates/match_correct.xml" />
        </qti-assessment-item>"""

        self.assertEqual(
            _canonical_xml(expected_item_xml),
            _canonical_xml(actual_item_xml),
        )

    def test_image_resize_failure_uses_original(self):
        bad_image = _create_unresizable_image()
        bad_image_url = exercises.CONTENT_STORAGE_FORMAT.format(bad_image.filename())
        item_type = exercises.SINGLE_SELECTION
        item = self._create_assessment_item(
            item_type,
            f"Question: ![x]({bad_image_url} =60x45)",
            [{"answer": "Answer A", "correct": True, "order": 1}],
        )
        bad_image.assessment_item = item
        bad_image.save()

        self._create_qti_zip(
            {
                "mastery_model": exercises.M_OF_N,
                "randomize": True,
                "n": 1,
                "m": 1,
                "all_assessment_items": [item.assessment_id],
                "assessment_mapping": {item.assessment_id: item_type},
            }
        )

        exercise_file = self.exercise_node.files.get(preset_id=format_presets.QTI_ZIP)
        zip_file = self._validate_qti_zip_structure(exercise_file)

        image_path = f"items/images/{bad_image.filename()}"
        self.assertEqual(
            [name for name in zip_file.namelist() if name.startswith("items/images/")],
            [image_path],
        )
        self.assertEqual(zip_file.read(image_path), UNRESIZABLE_IMAGE_BYTES)
        item_xml = zip_file.read(
            f"items/{hex_to_qti_id(item.assessment_id)}.xml"
        ).decode("utf-8")
        self.assertIn(f'src="images/{bad_image.filename()}"', item_xml)

    def test_legacy_item_that_is_not_well_formed_xml_is_skipped(self):
        """A converted item with a sized image whose text isn't legal XML is logged and
        excluded, not fatal to publish."""
        image_file = create_studio_file(
            _png_bytes((400, 300)), preset=format_presets.EXERCISE_IMAGE, ext="png"
        )["db_file"]
        image_url = exercises.CONTENT_STORAGE_FORMAT.format(image_file.filename())
        item = self._create_assessment_item(
            exercises.INPUT_QUESTION,
            f"![x]({image_url} =60x45)",
            [{"answer": "a\x0bb", "correct": True, "order": 1}],
        )
        image_file.assessment_item = item
        image_file.save()

        with self.assertLogs(level="ERROR") as logs:
            self._create_qti_zip(_exercise_data([item]))
        self.assertTrue(
            any("is not well-formed XML" in message for message in logs.output)
        )
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.QTI_ZIP)
        zip_file = self._validate_qti_zip_structure(exercise_file)
        self.assertNotIn(
            f"items/{hex_to_qti_id(item.assessment_id)}.xml", zip_file.namelist()
        )

    def test_legacy_item_with_unconvertible_latex_publishes_its_source(self):
        latex = r"$$\begin{aligned}a&=b\end{aligned}$$"
        item = self._create_assessment_item(
            exercises.SINGLE_SELECTION,
            f"Solve {latex} now.",
            [{"answer": "$$x_$$", "correct": True, "order": 1}],
            [{"hint": r"$$\cancel$$", "order": 1}],
        )
        self._create_qti_zip(_exercise_data([item]))

        exercise_file = self.exercise_node.files.get(preset_id=format_presets.QTI_ZIP)
        zip_file = self._validate_qti_zip_structure(exercise_file)
        item_xml = zip_file.read(
            f"items/{hex_to_qti_id(item.assessment_id)}.xml"
        ).decode("utf-8")
        validation = validate_qti_item(item_xml)
        self.assertTrue(validation.is_valid, validation.errors)
        text = "".join(parse_qti_xml(item_xml).getroot().itertext())
        for source in (f"Solve {latex} now.", "$$x_$$", r"$$\cancel$$"):
            self.assertIn(source, text)

    def test_legacy_items_that_cannot_be_converted_are_skipped(self):
        good = self._create_assessment_item(
            exercises.SINGLE_SELECTION,
            "What is 2+2?",
            [{"answer": "4", "correct": True, "order": 1}],
        )
        bad = [
            self._create_assessment_item(
                exercises.SINGLE_SELECTION,
                question,
                [{"answer": "4", "correct": True, "order": 1}],
            )
            for question in (
                "<center>x</center>",
                '<p align="center">x</p>',
                "one<br>two",
            )
        ]

        self._assert_only_item_packaged(
            [good, *bad],
            hex_to_qti_id(good.assessment_id),
            logged=[
                f"{item.assessment_id} on node {self.exercise_node.pk} "
                "could not be converted to QTI"
                for item in bad
            ],
        )

    def _publish_legacy_sized_image(self, content, ext, width, height, ref_ext=None):
        image_file = create_studio_file(
            content, preset=format_presets.EXERCISE_IMAGE, ext=ext
        )["db_file"]
        image_url = exercises.CONTENT_STORAGE_FORMAT.format(
            f"{image_file.checksum}.{ref_ext or ext}"
        )
        item = self._create_assessment_item(
            exercises.SINGLE_SELECTION,
            f"![shape]({image_url} ={width}x{height})",
            [{"answer": "Answer A", "correct": True, "order": 1}],
        )
        image_file.assessment_item = item
        image_file.save()

        self._create_qti_zip(_exercise_data([item]))

        exercise_file = self.exercise_node.files.get(preset_id=format_presets.QTI_ZIP)
        zip_file = self._validate_qti_zip_structure(exercise_file)
        image_files = sorted(
            name for name in zip_file.namelist() if name.startswith("items/images/")
        )
        item_doc = parse_qti_xml(
            zip_file.read(f"items/{hex_to_qti_id(item.assessment_id)}.xml")
        )
        (img,) = item_doc.iter("{http://www.imsglobal.org/xsd/imsqtiasi_v3p0}img")
        return zip_file, image_file.filename(), image_files, img

    def test_legacy_sized_animated_gif_is_resized_with_its_frames(self):
        zip_file, filename, (image,), img = self._publish_legacy_sized_image(
            _animated_gif_bytes(), "gif", 60, 45
        )
        self.assertNotEqual(image, f"items/images/{filename}")
        self.assertEqual(f"items/{img.get('src')}", image)
        self.assertEqual((img.get("width"), img.get("height")), ("60", "45"))
        _assert_animated_60x45(self, zip_file.read(image))
        manifest_xml = zip_file.read("imsmanifest.xml").decode("utf-8")
        self.assertIn(f'<file href="{img.get("src")}" />', manifest_xml)

    def test_legacy_sized_exif_rotated_photo_is_resized_upright(self):
        zip_file, _, (image,), _ = self._publish_legacy_sized_image(
            _exif_rotated_jpeg_bytes(), "jpg", 150, 200
        )
        _assert_upright_150x200(self, zip_file.read(image))

    def test_legacy_image_sized_above_natural_size_ships_a_copy_at_that_size(self):
        zip_file, filename, (image,), img = self._publish_legacy_sized_image(
            _png_bytes((400, 300)), "png", 800, 600
        )
        self.assertNotEqual(image, f"items/images/{filename}")
        self.assertEqual(f"items/{img.get('src')}", image)
        self.assertEqual((img.get("width"), img.get("height")), ("800", "600"))
        with Image.open(BytesIO(zip_file.read(image))) as f:
            self.assertEqual(f.size, (800, 600))

    def test_legacy_image_with_a_fractional_size_carries_the_resized_size(self):
        zip_file, _, (image,), img = self._publish_legacy_sized_image(
            _png_bytes((400, 300)), "png", 200.6, 150.4
        )
        self.assertEqual((img.get("width"), img.get("height")), ("200", "150"))
        with Image.open(BytesIO(zip_file.read(image))) as f:
            self.assertEqual(f.size, (200, 150))

    def test_legacy_image_with_a_size_below_one_pixel_carries_no_size(self):
        for width, height in ((0.5, 0.5), (300, 0.6)):
            with self.subTest(width=width, height=height):
                *_, img = self._publish_legacy_sized_image(
                    _png_bytes((400, 300)), "png", width, height
                )
                self.assertEqual((img.get("width"), img.get("height")), (None, None))

    def _assert_legacy_uppercase_extension_resolves(self, width, height):
        zip_file, _, (image,), img = self._publish_legacy_sized_image(
            _png_bytes((400, 300)), "png", width, height, ref_ext="PNG"
        )
        self.assertEqual(f"items/{img.get('src')}", image)
        manifest_xml = zip_file.read("imsmanifest.xml").decode("utf-8")
        self.assertIn(f'<file href="{img.get("src")}" />', manifest_xml)

    def test_legacy_resized_image_with_an_uppercase_extension_resolves(self):
        self._assert_legacy_uppercase_extension_resolves(200, 150)

    def test_legacy_image_at_its_own_size_with_an_uppercase_extension_resolves(self):
        self._assert_legacy_uppercase_extension_resolves(400, 300)

    def test_legacy_sized_svg_with_an_uppercase_extension_is_resized(self):
        zip_file, _, (image,), img = self._publish_legacy_sized_image(
            SVG_BYTES, "svg", 200, 150, ref_ext="SVG"
        )
        self.assertEqual(f"items/{img.get('src')}", image)
        self.assertEqual(_svg_size(zip_file.read(image)), ("200", "150"))

    def test_multiple_question_types_mixed(self):
        """Test creating a QTI exercise with multiple supported question types"""
        # Create different types of supported questions with 32-char hex IDs
        assessment_id1 = "1111111111111111111111111111111a"
        assessment_id2 = "2222222222222222222222222222222b"
        assessment_id3 = "3333333333333333333333333333333c"

        qti_id1 = hex_to_qti_id(assessment_id1)
        qti_id2 = hex_to_qti_id(assessment_id2)
        qti_id3 = hex_to_qti_id(assessment_id3)

        item1 = self._create_assessment_item(
            exercises.SINGLE_SELECTION,
            "What is 2+2?",
            [
                {"answer": "4", "correct": True, "order": 1},
                {"answer": "5", "correct": False, "order": 2},
            ],
            assessment_id=assessment_id1,
        )

        item2 = self._create_assessment_item(
            exercises.MULTIPLE_SELECTION,
            "Select all even numbers:",
            [
                {"answer": "2", "correct": True, "order": 1},
                {"answer": "3", "correct": False, "order": 2},
                {"answer": "4", "correct": True, "order": 3},
                {"answer": "5", "correct": False, "order": 4},
            ],
            assessment_id=assessment_id2,
        )

        item3 = self._create_assessment_item(
            exercises.INPUT_QUESTION,
            "What is the capital of Spain?",
            [{"answer": "Madrid", "correct": True, "order": 1}],
            assessment_id=assessment_id3,
        )

        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 3,
            "m": 2,
            "all_assessment_items": [
                item1.assessment_id,
                item2.assessment_id,
                item3.assessment_id,
            ],
            "assessment_mapping": {
                item1.assessment_id: exercises.SINGLE_SELECTION,
                item2.assessment_id: exercises.MULTIPLE_SELECTION,
                item3.assessment_id: exercises.INPUT_QUESTION,
            },
        }

        self._create_qti_zip(exercise_data)
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.QTI_ZIP)
        zip_file = self._validate_qti_zip_structure(exercise_file)

        # Check that all question XML files are included
        expected_files = [
            f"items/{qti_id1}.xml",
            f"items/{qti_id2}.xml",
            f"items/{qti_id3}.xml",
        ]

        for expected_file in expected_files:
            self.assertIn(expected_file, zip_file.namelist())

        # Get the actual manifest content
        actual_manifest_xml = zip_file.read("imsmanifest.xml").decode("utf-8")

        # Expected manifest with all three resources
        expected_manifest_xml = f"""<?xml version="1.0" encoding="UTF-8"?>
<manifest xmlns="http://www.imsglobal.org/xsd/qti/qtiv3p0/imscp_v1p2" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.imsglobal.org/xsd/qti/qtiv3p0/imscp_v1p2 https://purl.imsglobal.org/spec/qti/v3p0/schema/xsd/imsqtiv3p0_imscpv1p2_v1p0.xsd" identifier="K_ty6CYdlQyH-3LoJh2VDIQ" version="1.0">
    <metadata>
        <schema>QTI Package</schema>
        <schemaversion>3.0.0</schemaversion>
    </metadata>
    <organizations />
    <resources>
        <resource identifier="{qti_id1}" type="imsqti_item_xmlv3p0" href="items/{qti_id1}.xml">
            <file href="items/{qti_id1}.xml" />
        </resource>
        <resource identifier="{qti_id2}" type="imsqti_item_xmlv3p0" href="items/{qti_id2}.xml">
            <file href="items/{qti_id2}.xml" />
        </resource>
        <resource identifier="{qti_id3}" type="imsqti_item_xmlv3p0" href="items/{qti_id3}.xml">
            <file href="items/{qti_id3}.xml" />
        </resource>
    </resources>
</manifest>"""

        # Compare normalized XML
        self.assertEqual(
            _normalize_xml(expected_manifest_xml),
            _normalize_xml(actual_manifest_xml),
        )

        self.assertEqual(exercise_file.checksum, "033780f045cbde8d8e0c52f7a9a18b71")

    def test_unsupported_question_type(self):
        """Test that unsupported question types raise appropriate errors"""
        assessment_id = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
        # Create an item with an unsupported type
        item = AssessmentItem.objects.create(
            contentnode=self.exercise_node,
            assessment_id=assessment_id,
            type="UNSUPPORTED_TYPE",
            question="This is an unsupported question type",
            answers="[]",
            hints="[]",
            raw_data="{}",
            order=1,
        )

        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 1,
            "m": 1,
            "all_assessment_items": [item.assessment_id],
            "assessment_mapping": {item.assessment_id: "UNSUPPORTED_TYPE"},
        }

        with self.assertRaises(ValueError) as context:
            self._create_qti_zip(exercise_data)

        self.assertIn("Unsupported question type", str(context.exception))

    def test_manifest_structure_single_item(self):
        """Test that the IMS manifest has proper structure and metadata for a single item"""
        assessment_id = "cccccccccccccccccccccccccccccccc"
        item = self._create_assessment_item(
            exercises.SINGLE_SELECTION,
            "Test question",
            [{"answer": "Test answer", "correct": True, "order": 1}],
            assessment_id=assessment_id,
        )

        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 1,
            "m": 1,
            "all_assessment_items": [item.assessment_id],
            "assessment_mapping": {item.assessment_id: exercises.SINGLE_SELECTION},
        }

        self._create_qti_zip(exercise_data)
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.QTI_ZIP)
        zip_file = self._validate_qti_zip_structure(exercise_file)

        # Get the actual manifest content
        actual_manifest_xml = zip_file.read("imsmanifest.xml").decode("utf-8")

        # Expected exact manifest structure
        expected_manifest_xml = """<?xml version="1.0" encoding="UTF-8"?>
<manifest xmlns="http://www.imsglobal.org/xsd/qti/qtiv3p0/imscp_v1p2" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.imsglobal.org/xsd/qti/qtiv3p0/imscp_v1p2 https://purl.imsglobal.org/spec/qti/v3p0/schema/xsd/imsqtiv3p0_imscpv1p2_v1p0.xsd" identifier="K_ty6CYdlQyH-3LoJh2VDIQ" version="1.0">
    <metadata>
        <schema>QTI Package</schema>
        <schemaversion>3.0.0</schemaversion>
    </metadata>
    <organizations />
    <resources>
        <resource identifier="KzMzMzMzMzMzMzMzMzMzMzA" type="imsqti_item_xmlv3p0" href="items/KzMzMzMzMzMzMzMzMzMzMzA.xml">
            <file href="items/KzMzMzMzMzMzMzMzMzMzMzA.xml" />
        </resource>
    </resources>
</manifest>"""

        # Compare normalized XML
        self.assertEqual(
            _normalize_xml(expected_manifest_xml),
            _normalize_xml(actual_manifest_xml),
        )

    def test_native_qti_item_written_as_authored(self):
        """Publishing rewrites the root's xml:lang to the node's language, which here is the
        language the item already declares, so the item is otherwise unchanged. Stamping an
        item that declares none is covered in test_exportchannel.
        """
        raw_data = _item_xml(
            "native_item_1",
            "Native Item",
            '<qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="identifier">'
            "<qti-correct-response><qti-value>choice_0</qti-value></qti-correct-response>"
            "</qti-response-declaration>",
            '<qti-choice-interaction response-identifier="RESPONSE" max-choices="1" min-choices="0" '
            'orientation="vertical"><qti-prompt>Pick one.</qti-prompt>'
            '<qti-simple-choice identifier="choice_0" show-hide="show" fixed="false">A</qti-simple-choice>'
            '<qti-simple-choice identifier="choice_1" show-hide="show" fixed="false">B</qti-simple-choice>'
            "</qti-choice-interaction>",
        )
        item = self._create_native_qti_item(raw_data)
        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 5,
            "m": 3,
            "all_assessment_items": [item.assessment_id],
            "assessment_mapping": {item.assessment_id: exercises.QTI},
        }
        self._create_qti_zip(exercise_data)
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.QTI_ZIP)
        zip_file = self._validate_qti_zip_structure(exercise_file)
        self.assertIn("items/native_item_1.xml", zip_file.namelist())
        item_xml = zip_file.read("items/native_item_1.xml").decode("utf-8")
        self.assertEqual(_canonical_xml(item_xml), _canonical_xml(raw_data))

    def test_native_qti_item_published_without_studio_attributes(self):
        """The QTI editor's data-studio-* markers are for reopening an item, not for Kolibri."""
        raw_data = _item_xml(
            "native_item_1",
            "Native Item",
            '<qti-response-declaration identifier="r1" cardinality="single" base-type="identifier">'
            "<qti-correct-response><qti-value>c1</qti-value></qti-correct-response>"
            "</qti-response-declaration>",
            '<p data-studio-prompt="">Pick the word.</p>'
            '<p>The <qti-inline-choice-interaction response-identifier="r1" shuffle="false">'
            '<qti-inline-choice identifier="c1">sky</qti-inline-choice>'
            "</qti-inline-choice-interaction> is blue.</p>",
        )
        item = self._create_native_qti_item(raw_data)
        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 1,
            "m": 1,
            "all_assessment_items": [item.assessment_id],
            "assessment_mapping": {item.assessment_id: exercises.QTI},
        }
        self._create_qti_zip(exercise_data)
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.QTI_ZIP)
        zip_file = self._validate_qti_zip_structure(exercise_file)
        item_xml = zip_file.read("items/native_item_1.xml").decode("utf-8")
        self.assertEqual(
            _canonical_xml(item_xml),
            _canonical_xml(raw_data.replace(' data-studio-prompt=""', "")),
        )

    def test_native_qti_item_formulas_published_as_mathml(self):
        item = self._create_native_qti_item(FORMULA_CHOICE_ITEM)

        self._create_qti_zip(_exercise_data([item]))

        exercise_file = self.exercise_node.files.get(preset_id=format_presets.QTI_ZIP)
        zip_file = self._validate_qti_zip_structure(exercise_file)
        item_xml = zip_file.read("items/item_1.xml")
        root = parse_qti_xml(item_xml).getroot()
        annotations = root.findall(f".//{{{MATHML_NAMESPACE}}}annotation")
        self.assertEqual([a.text for a in annotations], ["x^2"] * 3)
        self.assertEqual(root.xpath("//*[@data-latex]"), [])
        validation = validate_qti_item(item_xml)
        self.assertTrue(validation.is_valid, validation.errors)
        item.refresh_from_db()
        self.assertEqual(item.raw_data, FORMULA_CHOICE_ITEM)

    def test_native_qti_item_media_included_and_addressed(self):
        # fileobj_exercise_image() writes real bytes to storage keyed by their
        # actual md5 checksum + "jpg" ext -- use that real checksum/ext rather
        # than a hardcoded one, or _write_qti_media_files' storage.open() call
        # finds nothing there (see test_exercise_with_image, same file).
        image_file = fileobj_exercise_image()
        raw_data = self.NATIVE_ITEM_XML.format(
            checksum=image_file.checksum, ext=image_file.file_format_id
        )
        item = self._create_native_qti_item(raw_data)
        image_file.assessment_item = item
        image_file.save()
        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 5,
            "m": 3,
            "all_assessment_items": [item.assessment_id],
            "assessment_mapping": {item.assessment_id: exercises.QTI},
        }
        self._create_qti_zip(exercise_data)
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.QTI_ZIP)
        zip_file = self._validate_qti_zip_structure(exercise_file)
        media_filename = f"{image_file.checksum}.{image_file.file_format_id}"
        # Media files can't sit bare alongside the item XML in items/ - they go in
        # items/images/, matching the legacy generator's layout.
        self.assertIn(f"items/images/{media_filename}", zip_file.namelist())
        self.assertNotIn(f"items/{media_filename}", zip_file.namelist())
        manifest = zip_file.read("imsmanifest.xml").decode("utf-8")
        self.assertIn(f"images/{media_filename}", manifest)

        item_xml = zip_file.read("items/native_item_1.xml").decode("utf-8")
        # The media path is remapped; nothing else about the item changes.
        self.assertEqual(
            _canonical_xml(item_xml),
            _canonical_xml(
                raw_data.replace(media_filename, f"images/{media_filename}")
            ),
        )

    def test_native_qti_item_media_written_as_an_entity_is_addressed(self):
        image_file = fileobj_exercise_image()
        media_filename = f"{image_file.checksum}.{image_file.file_format_id}"
        declaration, _, item_body = self.NATIVE_ITEM_XML.format(
            checksum=image_file.checksum, ext=image_file.file_format_id
        ).partition("?>")
        raw_data = (
            f'{declaration}?><!DOCTYPE qti-assessment-item [<!ENTITY e "{media_filename}">]>'
            + item_body.replace(f'src="{media_filename}"', 'src="&e;"')
        )
        item = self._create_native_qti_item(raw_data)
        image_file.assessment_item = item
        image_file.save()
        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 5,
            "m": 3,
            "all_assessment_items": [item.assessment_id],
            "assessment_mapping": {item.assessment_id: exercises.QTI},
        }
        self._create_qti_zip(exercise_data)
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.QTI_ZIP)
        zip_file = self._validate_qti_zip_structure(exercise_file)
        self.assertIn(f"items/images/{media_filename}", zip_file.namelist())
        item_xml = zip_file.read("items/native_item_1.xml").decode("utf-8")
        self.assertNotIn("&e;", item_xml)
        img = parse_qti_xml(item_xml.encode("utf-8")).find(".//{*}img")
        self.assertEqual(img.get("src"), f"images/{media_filename}")

    def test_native_qti_item_invalid_raw_data_is_skipped(self):
        """An item that fails schema validation is logged and excluded, not fatal to publish."""
        item = self._create_native_qti_item(INVALID_CHOICE_ITEM)
        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 5,
            "m": 3,
            "all_assessment_items": [item.assessment_id],
            "assessment_mapping": {item.assessment_id: exercises.QTI},
        }
        with self.assertLogs(level="ERROR") as logs:
            self._create_qti_zip(exercise_data)
        self.assertTrue(
            any("failed schema validation" in message for message in logs.output)
        )
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.QTI_ZIP)
        zip_file = self._validate_qti_zip_structure(exercise_file)
        self.assertEqual(
            [name for name in zip_file.namelist() if name.startswith("items/")], []
        )

    def test_native_qti_item_valid_only_in_its_declared_encoding_is_packaged(self):
        """U+FFFF's UTF-8 bytes are legal XML text read as Latin-1: validation passes the
        item, so publishing must read it the same way."""
        raw_data = VALID_CHOICE_ITEM.replace(
            'encoding="UTF-8"', 'encoding="ISO-8859-1"'
        ).replace("<qti-prompt>", "<qti-prompt>￿")
        item = self._create_native_qti_item(raw_data)
        self._create_qti_zip(_exercise_data([item]))
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.QTI_ZIP)
        zip_file = self._validate_qti_zip_structure(exercise_file)
        self.assertIn("items/item_1.xml", zip_file.namelist())

    def _assert_only_item_packaged(
        self, items, identifier, logged=("no correct answer",)
    ):
        with self.assertLogs(level="WARNING") as logs:
            self._create_qti_zip(_exercise_data(items))
        for text in logged:
            self.assertTrue(
                any(text in message for message in logs.output), (text, logs.output)
            )
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.QTI_ZIP)
        zip_file = self._validate_qti_zip_structure(exercise_file)
        self.assertEqual(
            [name for name in zip_file.namelist() if name.startswith("items/")],
            [f"items/{identifier}.xml"],
        )
        manifest = zip_file.read("imsmanifest.xml").decode("utf-8")
        self.assertEqual(manifest.count("<resource "), 1)

    def test_legacy_answerless_input_question_images_are_not_packaged(self):
        choice = self._create_assessment_item(
            exercises.SINGLE_SELECTION,
            "What is 2+2?",
            [{"answer": "4", "correct": True, "order": 1}],
        )
        image_file = fileobj_exercise_image()
        image_url = exercises.CONTENT_STORAGE_FORMAT.format(image_file.filename())
        answerless = self._create_assessment_item(
            exercises.INPUT_QUESTION,
            f"How many sides? ![shape]({image_url})",
            [{"answer": "", "correct": True, "order": 1}],
        )
        image_file.assessment_item = answerless
        image_file.save()
        self._assert_only_item_packaged(
            [choice, answerless], hex_to_qti_id(choice.assessment_id)
        )

    def test_legacy_input_question_answer_blanked_by_processing_is_skipped(self):
        choice = self._create_assessment_item(
            exercises.SINGLE_SELECTION,
            "What is 2+2?",
            [{"answer": "4", "correct": True, "order": 1}],
        )
        zero_size_image = exercises.CONTENT_STORAGE_FORMAT.format(f"{'a' * 32}.png")
        answerless = self._create_assessment_item(
            exercises.INPUT_QUESTION,
            "What is 6 times 7?",
            [{"answer": f"![]({zero_size_image} =0x0)", "correct": True, "order": 1}],
        )
        self._assert_only_item_packaged(
            [choice, answerless], hex_to_qti_id(choice.assessment_id)
        )

    def test_legacy_input_question_zero_answer_is_packaged(self):
        item = self._create_assessment_item(
            exercises.INPUT_QUESTION,
            "What is 5 minus 5?",
            [{"answer": 0, "correct": True, "order": 1}],
        )
        self._create_qti_zip(_exercise_data([item]))
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.QTI_ZIP)
        zip_file = self._validate_qti_zip_structure(exercise_file)
        item_xml = zip_file.read(
            f"items/{hex_to_qti_id(item.assessment_id)}.xml"
        ).decode("utf-8")
        self.assertIn("<qti-value>0</qti-value>", item_xml)

    def test_native_answerless_float_entry_is_skipped(self):
        choice = self._create_native_qti_item(VALID_CHOICE_ITEM)
        answerless = self._create_native_qti_item(_text_item("single", []))
        self._assert_only_item_packaged([choice, answerless], "item_1")

    def test_native_custom_processed_float_entry_is_packaged(self):
        item = self._create_native_qti_item(TOLERANCE_ITEM)
        self._create_qti_zip(_exercise_data([item]))
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.QTI_ZIP)
        zip_file = self._validate_qti_zip_structure(exercise_file)
        self.assertIn("items/item_text.xml", zip_file.namelist())

    def _assert_missing_media_is_logged_and_omitted(self, raw_data):
        item = self._create_native_qti_item(raw_data)  # no File row linked
        with self.assertLogs(level="ERROR") as logs:
            self._create_qti_zip(_exercise_data([item]))
        self.assertTrue(
            any("no matching File record linked" in message for message in logs.output)
        )
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.QTI_ZIP)
        zip_file = self._validate_qti_zip_structure(exercise_file)
        self.assertIn("items/native_item_1.xml", zip_file.namelist())
        self.assertNotIn(f"items/{'b' * 32}.png", zip_file.namelist())

    def test_native_qti_item_missing_media_file_is_logged_and_omitted(self):
        """A dangling media reference is logged and skipped, not fatal to publish."""
        self._assert_missing_media_is_logged_and_omitted(
            self.NATIVE_ITEM_XML.format(checksum="b" * 32, ext="png")
        )

    def test_native_qti_sized_image_missing_media_file_is_logged_and_omitted(self):
        self._assert_missing_media_is_logged_and_omitted(
            self.NATIVE_ITEM_XML.format(checksum="b" * 32, ext="png").replace(
                'alt="diagram"', 'alt="diagram" width="200" height="150"'
            )
        )

    def _create_native_qti_image_item(self, image_file, imgs):
        raw_data = self.NATIVE_ITEM_XML.replace(
            '<img src="{checksum}.{ext}" alt="diagram" />', imgs
        )
        item = self._create_native_qti_item(raw_data)
        image_file.assessment_item = item
        image_file.save()
        return item

    def _publish_native_qti_images(self, image_file, imgs):
        item = self._create_native_qti_image_item(image_file, imgs)
        self._create_qti_zip(_exercise_data([item]))
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.QTI_ZIP)
        zip_file = self._validate_qti_zip_structure(exercise_file)
        item_doc = parse_qti_xml(zip_file.read("items/native_item_1.xml"))
        img_elements = item_doc.iter("{http://www.imsglobal.org/xsd/imsqtiasi_v3p0}img")
        image_files = sorted(
            name for name in zip_file.namelist() if name.startswith("items/images/")
        )
        return zip_file, list(img_elements), image_files

    def test_native_qti_sized_images_ship_resized_per_size(self):
        image_file = fileobj_exercise_image(size=(400, 300), color="blue")
        filename = image_file.filename()

        zip_file, imgs, image_files = self._publish_native_qti_images(
            image_file, self.TWO_SIZE_IMGS.format(filename=filename)
        )

        self.assertEqual(len(image_files), 2, image_files)
        self.assertNotIn(f"items/images/{filename}", image_files)
        self.assertEqual(imgs[0].get("src"), imgs[1].get("src"))
        manifest = zip_file.read("imsmanifest.xml").decode("utf-8")
        for img in imgs:
            size = (int(img.get("width")), int(img.get("height")))
            with Image.open(BytesIO(zip_file.read(f"items/{img.get('src')}"))) as f:
                self.assertEqual(f.size, size)
            self.assertIn(img.get("src"), manifest)

    def test_native_qti_image_sized_and_unsized_ships_both(self):
        image_file = fileobj_exercise_image(size=(400, 300), color="blue")
        filename = image_file.filename()

        _, imgs, image_files = self._publish_native_qti_images(
            image_file,
            f'<img src="{filename}" alt="a" width="200" height="150" />'
            f'<img src="{filename}" alt="b" />',
        )

        self.assertEqual(len(image_files), 2, image_files)
        self.assertEqual(imgs[1].get("src"), f"images/{filename}")
        self.assertNotEqual(imgs[0].get("src"), f"images/{filename}")
        self.assertIn(f"items/{imgs[0].get('src')}", image_files)
        self.assertIn(f"items/images/{filename}", image_files)

    def _assert_native_qti_ships_original(self, filename, imgs, image_files):
        self.assertEqual(image_files, [f"items/images/{filename}"])
        self.assertEqual(imgs[0].get("src"), f"images/{filename}")

    def test_native_qti_sized_image_that_fails_to_resize_ships_original(self):
        image_file = _create_unresizable_image()
        filename = image_file.filename()

        _, imgs, image_files = self._publish_native_qti_images(
            image_file, f'<img src="{filename}" alt="a" width="200" height="150" />'
        )

        self._assert_native_qti_ships_original(filename, imgs, image_files)

    def _publish_sized_native_qti_images(self, content, ext, *sizes):
        image_file = create_studio_file(
            content, preset=format_presets.EXERCISE_IMAGE, ext=ext
        )["db_file"]
        zip_file, imgs, image_files = self._publish_native_qti_images(
            image_file,
            "".join(
                f'<img src="{image_file.filename()}" alt="a" '
                f'width="{width}" height="{height}" />'
                for width, height in sizes
            ),
        )
        return zip_file, image_file.filename(), imgs, image_files

    def test_native_qti_image_sized_over_the_pixel_budget_ships_original(self):
        _, filename, imgs, image_files = self._publish_sized_native_qti_images(
            _png_bytes((40, 30)), "png", (20000, 15000)
        )

        self._assert_native_qti_ships_original(filename, imgs, image_files)

    def test_native_qti_sized_image_ships_the_resize_even_when_it_is_larger(self):
        _, filename, imgs, image_files = self._publish_sized_native_qti_images(
            _flat_colour_png_bytes(), "png", (200, 150)
        )

        self.assertEqual(image_files, [f"items/{imgs[0].get('src')}"])
        self.assertNotEqual(imgs[0].get("src"), f"images/{filename}")

    def test_native_qti_sized_svg_ships_a_scaled_copy_per_size(self):
        with self.assertNoLogs(level="WARNING"):
            (
                zip_file,
                filename,
                imgs,
                image_files,
            ) = self._publish_sized_native_qti_images(
                SVG_BYTES, "svg", (200, 150), (200, 150), (100, 75)
            )

        self.assertEqual(len(image_files), 2, image_files)
        self.assertNotIn(f"items/images/{filename}", image_files)
        for img in imgs:
            content = zip_file.read(f"items/{img.get('src')}")
            self.assertEqual(_svg_size(content), (img.get("width"), img.get("height")))
            self.assertIn(b'viewBox="0 0 400 300"', content)

    def test_native_qti_sized_svg_without_a_natural_size_ships_original(self):
        _, filename, imgs, image_files = self._publish_sized_native_qti_images(
            b'<svg xmlns="http://www.w3.org/2000/svg" width="50%"/>', "svg", (200, 150)
        )

        self._assert_native_qti_ships_original(filename, imgs, image_files)

    def _perseus_exercise_json(self, items):
        self._create_perseus_zip(_exercise_data(items))
        exercise_file = self.exercise_node.files.get(preset_id=format_presets.EXERCISE)
        with storage.open(exercise_file.file_on_disk.name, "rb") as f:
            zip_file = zipfile.ZipFile(BytesIO(f.read()))
        item_files = sorted(
            name
            for name in zip_file.namelist()
            if name.endswith(".json") and name != "exercise.json"
        )
        exercise_json = json.loads(zip_file.read("exercise.json").decode("utf-8"))
        return exercise_json, item_files

    def test_native_qti_items_sharing_a_whitespace_padded_identifier_are_left_out(
        self,
    ):
        clashing = [
            self._create_native_qti_item(VALID_CHOICE_ITEM),
            self._create_native_qti_item(
                VALID_CHOICE_ITEM.replace(
                    'identifier="item_1"', 'identifier=" item_1 "'
                )
            ),
        ]
        other = self._create_native_qti_item(ITEM_2_CHOICE_ITEM)
        self._assert_only_item_packaged(
            [*clashing, other],
            "item_2",
            logged=[item.assessment_id for item in clashing],
        )

    def test_native_qti_item_with_whitespace_padded_identifier_has_one_id_in_both_archives(
        self,
    ):
        item = self._create_native_qti_item(
            VALID_CHOICE_ITEM.replace('identifier="item_1"', 'identifier=" item_1 "')
        )
        self._create_qti_zip(_exercise_data([item]))
        qti_file = self.exercise_node.files.get(preset_id=format_presets.QTI_ZIP)
        with qti_file.file_on_disk.open("rb") as f:
            self.assertEqual(get_assessment_ids_from_manifest(f), ["item_1"])
        exercise_json, item_files = self._perseus_exercise_json([item])
        self.assertEqual(exercise_json["all_assessment_items"], ["item_1"])
        self.assertEqual(item_files, ["item_1.json"])

    def test_answerless_input_question_with_non_hex_id_is_left_out(self):
        native = self._create_native_qti_item(VALID_CHOICE_ITEM)
        answerless = self._create_assessment_item(
            exercises.INPUT_QUESTION, "What is 2+2?", [], assessment_id="not-hex-input"
        )
        self._assert_only_item_packaged([native, answerless], "item_1")

    def test_native_qti_item_sharing_identifier_with_invalid_item_is_packaged(self):
        valid = self._create_native_qti_item(VALID_CHOICE_ITEM)
        invalid = self._create_native_qti_item(INVALID_CHOICE_ITEM)
        self._assert_only_item_packaged(
            [valid, invalid], "item_1", logged=["failed schema validation"]
        )

    def test_native_qti_item_sharing_a_legacy_item_identifier_is_left_out(self):
        legacy = self._create_assessment_item(
            exercises.SINGLE_SELECTION,
            "What is 2+2?",
            [{"answer": "4", "correct": True, "order": 1}],
        )
        native = self._create_native_qti_item(
            VALID_CHOICE_ITEM.replace(
                'identifier="item_1"',
                f'identifier="{hex_to_qti_id(legacy.assessment_id)}"',
            )
        )
        other = self._create_native_qti_item(ITEM_2_CHOICE_ITEM)
        self._assert_only_item_packaged(
            [legacy, native, other],
            "item_2",
            logged=[legacy.assessment_id, native.assessment_id],
        )

    def test_native_qti_item_sharing_an_identifier_has_no_images_packaged(self):
        image_file = fileobj_exercise_image()
        clashing = self._create_native_qti_item(
            self.NATIVE_ITEM_XML.format(
                checksum=image_file.checksum, ext=image_file.file_format_id
            )
        )
        image_file.assessment_item = clashing
        image_file.save()
        duplicate = self._create_native_qti_item(
            VALID_CHOICE_ITEM.replace(
                'identifier="item_1"', 'identifier="native_item_1"'
            )
        )
        other = self._create_native_qti_item(ITEM_2_CHOICE_ITEM)

        self._assert_only_item_packaged(
            [clashing, duplicate, other],
            "item_2",
            logged=[clashing.assessment_id, duplicate.assessment_id],
        )

    def test_perseus_archive_leaves_out_schema_invalid_native_items(self):
        legacy = self._create_assessment_item(
            exercises.SINGLE_SELECTION,
            "What is 2+2?",
            [{"answer": "4", "correct": True, "order": 1}],
        )
        invalid = self._create_native_qti_item(INVALID_CHOICE_ITEM)
        exercise_json, item_files = self._perseus_exercise_json([legacy, invalid])
        legacy_id = hex_to_qti_id(legacy.assessment_id)
        self.assertEqual(exercise_json["all_assessment_items"], [legacy_id])
        self.assertEqual(item_files, [f"{legacy_id}.json"])

    def test_republish_replaces_stale_native_qti_archive(self):
        item = self._create_native_qti_item(VALID_CHOICE_ITEM)
        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 5,
            "m": 3,
            "all_assessment_items": [item.assessment_id],
            "assessment_mapping": {item.assessment_id: exercises.QTI},
        }
        self._create_qti_zip(exercise_data)
        first_checksum = self.exercise_node.files.get(
            preset_id=format_presets.QTI_ZIP
        ).checksum

        item.raw_data = VALID_CHOICE_ITEM.replace("Sample Item", "Renamed Item")
        item.save()
        self._create_qti_zip(exercise_data)

        self.assertEqual(
            self.exercise_node.files.filter(preset_id=format_presets.QTI_ZIP).count(), 1
        )
        second_checksum = self.exercise_node.files.get(
            preset_id=format_presets.QTI_ZIP
        ).checksum
        self.assertNotEqual(first_checksum, second_checksum)

    def test_native_qti_perseus_derivation(self):
        """A native QTI choice item is derived into a rendered Perseus item JSON."""
        catalog_info = SINGLE_HINT_CATALOG.format(hint="First hint.")
        raw_data = VALID_CHOICE_ITEM.replace(
            "<qti-response-processing", catalog_info + "<qti-response-processing"
        )
        item = self._create_native_qti_item(raw_data)
        exercise_data = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "n": 5,
            "m": 3,
            "all_assessment_items": [item.assessment_id],
            "assessment_mapping": {item.assessment_id: exercises.QTI},
        }

        self._create_perseus_zip(exercise_data)

        exercise_file = self.exercise_node.files.get(preset_id=format_presets.EXERCISE)
        with storage.open(exercise_file.file_on_disk.name, "rb") as f:
            zip_file = zipfile.ZipFile(BytesIO(f.read()))

        # The derived item JSON is named by the QTI item's root identifier (not
        # the raw hex assessment_id), so it matches the id the QTI manifest
        # records in the node's assessment metadata — how older Kolibri resolves
        # the Perseus item. VALID_CHOICE_ITEM's root identifier is "item_1".
        qti_id = parse_qti_xml(raw_data.encode("utf-8")).getroot().get("identifier")
        self.assertIn("exercise.json", zip_file.namelist())
        self.assertIn(f"{qti_id}.json", zip_file.namelist())

        # exercise.json must reference the derived item by its root identifier
        # and legacy type (not the raw hex id / "qti"), so restore_channel's
        # extract_assessment_items opens the item JSON that actually ships and
        # generate_assessment_item gets a mappable type.
        exercise_json = json.loads(zip_file.read("exercise.json").decode("utf-8"))
        self.assertEqual(exercise_json["all_assessment_items"], [qti_id])
        self.assertEqual(
            exercise_json["assessment_mapping"],
            {qti_id: exercises.SINGLE_SELECTION},
        )

        item_json = json.loads(zip_file.read(f"{qti_id}.json").decode("utf-8"))
        # Prompt is derived from the QTI qti-prompt.
        self.assertIn("Select the correct answer.", item_json["question"]["content"])
        # Choices and the correct answer match the QTI item.
        choices = item_json["question"]["widgets"]["radio 1"]["options"]["choices"]
        self.assertEqual(
            {(choice["content"], choice["correct"]) for choice in choices},
            {("Option A", True), ("Option B", False)},
        )
        # The kolibri-hint catalog card is derived back into a Perseus hint.
        hint_content = "".join(hint["content"] for hint in item_json["hints"])
        self.assertIn("First hint.", hint_content)

    def test_native_qti_perseus_derivation_keeps_formulas(self):
        item = self._create_native_qti_item(FORMULA_CHOICE_ITEM)

        self._create_perseus_zip(_exercise_data([item]))

        exercise_file = self.exercise_node.files.get(preset_id=format_presets.EXERCISE)
        with storage.open(exercise_file.file_on_disk.name, "rb") as f:
            zip_file = zipfile.ZipFile(BytesIO(f.read()))
        item_json = json.loads(zip_file.read("item_1.json").decode("utf-8"))
        self.assertIn("Is $x^2$ even?", item_json["question"]["content"])
        choices = item_json["question"]["widgets"]["radio 1"]["options"]["choices"]
        self.assertIn("$x^2$", [choice["content"] for choice in choices])
        self.assertEqual(
            [hint["content"] for hint in item_json["hints"]], ["Try $x^2$."]
        )

    def test_native_qti_perseus_derivation_resizes_sized_images(self):
        image_file = fileobj_exercise_image(size=(400, 300), color="blue")
        filename = image_file.filename()
        item = self._create_native_qti_image_item(
            image_file, self.TWO_SIZE_IMGS.format(filename=filename)
        )

        self._create_perseus_zip(_exercise_data([item]))

        exercise_file = self.exercise_node.files.get(preset_id=format_presets.EXERCISE)
        with storage.open(exercise_file.file_on_disk.name, "rb") as f:
            zip_file = zipfile.ZipFile(BytesIO(f.read()))
        image_files = [n for n in zip_file.namelist() if n.startswith("images/")]
        self.assertEqual(len(image_files), 2, image_files)
        self.assertNotIn(f"images/{filename}", image_files)

        item_json = json.loads(zip_file.read("native_item_1.json").decode("utf-8"))
        self.assertEqual(
            sorted(
                (size["width"], size["height"])
                for size in item_json["question"]["images"].values()
            ),
            [(100, 75), (200, 150)],
        )

    def test_native_qti_perseus_derivation_signed_numeric_answer(self):
        for value, expected in [("+5", 5), ("1E3", 1000), (" +5 ", 5), ("+0", 0)]:
            with self.subTest(value=value):
                self.exercise_node.assessment_items.all().delete()
                self.exercise_node.files.all().delete()
                raw_data = _text_item("single", [value])
                item = self._create_native_qti_item(raw_data)

                self._create_perseus_zip(_exercise_data([item]))

                exercise_file = self.exercise_node.files.get(
                    preset_id=format_presets.EXERCISE
                )
                with storage.open(exercise_file.file_on_disk.name, "rb") as f:
                    zip_file = zipfile.ZipFile(BytesIO(f.read()))
                qti_id = (
                    parse_qti_xml(raw_data.encode("utf-8")).getroot().get("identifier")
                )
                item_json = json.loads(zip_file.read(f"{qti_id}.json").decode("utf-8"))

                answers = item_json["question"]["widgets"]["numeric-input 1"][
                    "options"
                ]["answers"]
                self.assertEqual([answer["value"] for answer in answers], [expected])
