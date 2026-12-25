import io
import json
import os
import random
import string
import tempfile
import uuid
import zipfile
from contextlib import contextmanager
from copy import deepcopy
from unittest import mock

import pytest
from celery import states
from django.conf import settings
from django.core.management import call_command
from django.db import connections
from django_celery_results.models import TaskResult
from kolibri_content import models as kolibri_models
from kolibri_content.router import cleanup_content_database_connection
from kolibri_content.router import get_active_content_database
from kolibri_content.router import set_active_content_database
from le_utils.constants import content_kinds
from le_utils.constants import exercises
from le_utils.constants import format_presets
from le_utils.constants import modalities
from le_utils.constants.format_presets import RENDERABLE_PRESETS_ORDER
from le_utils.constants.labels import accessibility_categories
from le_utils.constants.labels import learning_activities
from le_utils.constants.labels import levels
from le_utils.constants.labels import needs
from le_utils.constants.labels import resource_type
from le_utils.constants.labels import subjects
from mock import patch

from .base import StudioTestCase
from .helpers import clear_tasks
from .testdata import channel
from .testdata import create_studio_file
from .testdata import node as create_node
from .testdata import slideshow
from .testdata import thumbnail_bytes
from .testdata import tree
from .utils.qti.test_perseus_derive import _text_item
from .utils.qti.test_validation import _item_xml
from .utils.qti.test_validation import ENTITY_CHOICE_ITEM
from .utils.qti.test_validation import ITEM_2_CHOICE_ITEM
from .utils.qti.test_validation import VALID_CHOICE_ITEM
from .utils.restricted_filesystemstorage import RestrictedFileSystemStorage
from contentcuration import models as cc
from contentcuration.models import CustomTaskMetadata
from contentcuration.utils.assessment.qti.archive import hex_to_qti_id
from contentcuration.utils.assessment.qti.constants import ResourceType
from contentcuration.utils.assessment.qti.imsmanifest import (
    get_assessment_ids_from_manifest,
)
from contentcuration.utils.assessment.qti.imsmanifest import Manifest
from contentcuration.utils.assessment.qti.imsmanifest import Resource
from contentcuration.utils.assessment.qti.imsmanifest import Resources
from contentcuration.utils.assessment.qti.validation import parse_qti_xml
from contentcuration.utils.assessment.qti.validation import validate_qti_item
from contentcuration.utils.celery.tasks import generate_task_signature
from contentcuration.utils.publish import ChannelIncompleteError
from contentcuration.utils.publish import convert_channel_thumbnail
from contentcuration.utils.publish import create_content_database
from contentcuration.utils.publish import create_draft_channel_version
from contentcuration.utils.publish import create_slideshow_manifest
from contentcuration.utils.publish import fill_published_fields
from contentcuration.utils.publish import map_prerequisites
from contentcuration.utils.publish import MIN_SCHEMA_VERSION
from contentcuration.utils.publish import NoneContentNodeTreeError
from contentcuration.utils.publish import publish_channel
from contentcuration.utils.publish import set_channel_icon_encoding
from contentcuration.viewsets.base import create_change_tracker

pytestmark = pytest.mark.django_db

# A schema-valid native QTI item whose single interaction (order) Perseus cannot
# express, so a node containing it must publish QTI only.
UNSUPPORTED_QTI_ITEM = _item_xml(
    "item_unsupported",
    "Unsupported Item",
    '<qti-response-declaration identifier="RESPONSE" cardinality="ordered" base-type="identifier">'
    "<qti-correct-response>"
    "<qti-value>choice_0</qti-value>"
    "<qti-value>choice_1</qti-value>"
    "</qti-correct-response>"
    "</qti-response-declaration>",
    '<qti-order-interaction response-identifier="RESPONSE">'
    "<qti-prompt>Put these in order.</qti-prompt>"
    '<qti-simple-choice identifier="choice_0" fixed="false">First</qti-simple-choice>'
    '<qti-simple-choice identifier="choice_1" fixed="false">Second</qti-simple-choice>'
    "</qti-order-interaction>",
)

# Perseus input questions are numeric-only, so this publishes QTI only.
STRING_ENTRY_QTI_ITEM = _text_item("single", ["cat"], base_type="string")

# Legacy input answers Perseus can't render as a finite number, or QTI converts
# to a string entry.
UNREADABLE_PERSEUS_INPUT_ANSWERS = ["Sphere", "1e400", "+50%"]

# Publishing strips a zero-size image.
ZERO_SIZE_IMAGE = (
    f"![]({exercises.CONTENT_STORAGE_FORMAT.format('a' * 32 + '.png')} =0x0)"
)

# Legacy input answers Perseus can render, and the numbers it renders.
# Publishing drops the image-only answer.
READABLE_PERSEUS_INPUT_ANSWERS = [
    (["+3"], [3]),
    ([" +3"], [3]),
    (["1E3"], [1000]),
    ([f"4{ZERO_SIZE_IMAGE}"], [4]),
    ([ZERO_SIZE_IMAGE, "4"], [4]),
]

UNCONVERTIBLE_INPUT_ANSWERS = ["Sph\x0bere", "a\ud800"]

CONTROL_CHARACTER_TITLE = "Control\x0b Character"

# Native float answers Kolibri's Number() does not read.
UNREADABLE_NATIVE_FLOAT_ANSWERS = ["1_000", "1_0E3", "٥", "５", "1/2", "1,000", "50%"]


QTI_EXTRA_FIELDS = {
    "options": {
        "completion_criteria": {
            "model": "mastery",
            "threshold": {"m": 1, "n": 2, "mastery_model": exercises.M_OF_N},
        }
    }
}

NATIVE_LEAD = (exercises.QTI, VALID_CHOICE_ITEM)
PERSEUS_LEAD = (exercises.PERSEUS_QUESTION, "{}")
READABLE_INPUTS = [
    (exercises.INPUT_QUESTION, answers) for answers, _ in READABLE_PERSEUS_INPUT_ANSWERS
]


# Larger than the signed 32-bit maximum (2_147_483_647); ~3 GB.
LARGE_FILE_SIZE = 3 * 1024 ** 3


def description():
    return "".join(random.sample(string.printable, 20))


COMMENTED_CHOICE_ITEM = VALID_CHOICE_ITEM.replace(
    "<qti-item-body>", "<qti-item-body><!-- note -->", 1
)

NO_IDENTIFIER_CHOICE_ITEM = VALID_CHOICE_ITEM.replace(' identifier="item_1"', "")

INVALID_ITEM_2_CHOICE_ITEM = ITEM_2_CHOICE_ITEM.replace(
    'orientation="vertical"', 'orientation="sideways"'
)


@contextmanager
def _open_archive(node, preset):
    archive_file = node.files.get(preset_id=preset)
    with archive_file.file_on_disk.open("rb") as file_handle, zipfile.ZipFile(
        file_handle
    ) as archive:
        yield archive


def _read_perseus_archive(node):
    with _open_archive(node, format_presets.EXERCISE) as archive:
        item_stems = {
            name[: -len(".json")]
            for name in archive.namelist()
            if name.endswith(".json") and name != "exercise.json"
        }
        return item_stems, json.loads(archive.read("exercise.json"))


class ExportChannelTestBase(StudioTestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.patch_copy_db = patch("contentcuration.utils.publish.save_export_database")
        cls.patch_copy_db.start()

    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        cls.patch_copy_db.stop()

    def _create_assessment_item(
        self,
        node,
        item_type,
        raw_data,
        order,
        question="What is 2+2?",
        answers=("4",),
    ):
        return cc.AssessmentItem.objects.create(
            contentnode=node,
            assessment_id=uuid.uuid4().hex,
            type=item_type,
            question=question,
            answers=json.dumps(
                [
                    {"answer": answer, "correct": True, "order": answer_order}
                    for answer_order, answer in enumerate(answers, start=1)
                ]
            ),
            hints="[]",
            raw_data=raw_data,
            order=order,
            randomize=False,
        ).assessment_id

    def _create_native_qti_exercise(self, title, raw_items, parent):
        exercise = create_node(
            {"kind_id": "exercise", "title": title, "extra_fields": QTI_EXTRA_FIELDS},
            parent=parent,
        )
        for item_order, raw_data in enumerate(raw_items, start=1):
            self._create_assessment_item(
                exercise, exercises.QTI, raw_data, item_order, question="", answers=()
            )

    def _create_mixed_exercise(self, title, lead, items, parent):
        lead_type, lead_raw_data = lead
        mixed_exercise = create_node(
            {"kind_id": "exercise", "title": title, "extra_fields": QTI_EXTRA_FIELDS},
            parent=parent,
        )
        self._create_assessment_item(
            mixed_exercise, lead_type, lead_raw_data, 1, question="", answers=()
        )
        for item_order, (item_type, answers) in enumerate(items, start=2):
            self._create_assessment_item(
                mixed_exercise,
                item_type,
                "{}",
                item_order,
                question="What is the answer?",
                answers=answers,
            )
        return mixed_exercise

    def tearDown(self):
        # Clean up datbase connection after the test
        cleanup_content_database_connection(self.tempdb)
        super().tearDown()
        set_active_content_database(None)
        if os.path.exists(self.tempdb):
            os.remove(self.tempdb)

    def _read_qti_manifest_ids(self, node):
        qti_file = node.files.get(preset_id=format_presets.QTI_ZIP)
        with qti_file.file_on_disk.open("rb") as file_handle:
            return get_assessment_ids_from_manifest(file_handle)

    def _read_qti_item(self, node, item_id):
        with _open_archive(node, format_presets.QTI_ZIP) as archive:
            return parse_qti_xml(archive.read(f"items/{item_id}.xml")).getroot()

    def _assessment_ids(self, node):
        return list(
            node.assessment_items.order_by("order").values_list(
                "assessment_id", flat=True
            )
        )

    def _legacy_qti_ids(self, node):
        return [
            hex_to_qti_id(assessment_id) for assessment_id in self._assessment_ids(node)
        ]

    def _numeric_input_answers(self, node):
        with _open_archive(node, format_presets.EXERCISE) as archive:
            for name in archive.namelist():
                if not name.endswith(".json") or name == "exercise.json":
                    continue
                item = json.loads(archive.read(name))
                widgets = item.get("question", {}).get("widgets", {})
                for widget in widgets.values():
                    if widget["type"] == "numeric-input":
                        yield name, [
                            answer["value"] for answer in widget["options"]["answers"]
                        ]

    def _published_item_ids(self, title):
        return (
            kolibri_models.ContentNode.objects.get(title=title)
            .assessmentmetadata.get()
            .assessment_item_ids
        )

    def _assert_archive_ids_match_assessment_metadata(self, title, item_count):
        node = cc.ContentNode.objects.get(title=title)
        manifest_ids = self._read_qti_manifest_ids(node)
        item_stems, exercise_data = _read_perseus_archive(node)

        assessment_item_ids = self._published_item_ids(title)

        self.assertEqual(len(assessment_item_ids), item_count)
        self.assertEqual(manifest_ids, assessment_item_ids)
        self.assertEqual(item_stems, set(assessment_item_ids))
        self.assertEqual(exercise_data["all_assessment_items"], assessment_item_ids)
        self.assertEqual(
            set(exercise_data["assessment_mapping"]), set(assessment_item_ids)
        )

    def _store_archive(self, node, preset, item_ids, item_json="{}"):
        archive_bytes = io.BytesIO()
        with zipfile.ZipFile(archive_bytes, "w") as archive:
            if preset == format_presets.QTI_ZIP:
                manifest = Manifest(
                    identifier="pkg",
                    resources=Resources(
                        resources=[
                            Resource(
                                identifier=item_id,
                                type_=ResourceType.ASSESSMENT_ITEM.value,
                            )
                            for item_id in item_ids
                        ]
                    ),
                )
                archive.writestr("imsmanifest.xml", manifest.to_xml_string())
            else:
                archive.writestr(
                    "exercise.json", json.dumps({"all_assessment_items": item_ids})
                )
                for item_id in item_ids:
                    archive.writestr(f"{item_id}.json", item_json)
        node.files.filter(preset_id=preset).delete()
        db_file = create_studio_file(
            archive_bytes.getvalue(),
            preset=preset,
            ext="zip" if preset == format_presets.QTI_ZIP else "perseus",
        )["db_file"]
        db_file.contentnode = node
        db_file.save()

    def _republish_unchanged(self, node):
        cc.ContentNode.objects.filter(pk=node.pk).update(changed=False)
        self._republish(force_exercises=False)

    def _republish(self, force_exercises):
        cleanup_content_database_connection(self.tempdb)
        os.remove(self.tempdb)
        self.tempdb = create_content_database(
            self.content_channel, True, self.admin_user.id, force_exercises
        )
        set_active_content_database(self.tempdb)


class ExportChannelTestCase(ExportChannelTestBase):
    def setUp(self):
        super(ExportChannelTestCase, self).setUp()
        self.content_channel = channel()

        # Make a ricecooker channel to test inheritance behaviour
        self.content_channel.ricecooker_version = "0.7.1"
        self.content_channel.save()

        # Add some incomplete nodes to ensure they don't get published.
        new_node = create_node(
            {"kind_id": "topic", "title": "Incomplete topic", "children": []}
        )
        new_node.complete = False
        new_node.parent = self.content_channel.main_tree
        new_node.save()

        new_video = create_node(
            {"kind_id": "video", "title": "Incomplete video", "children": []}
        )
        new_video.complete = False
        new_video.parent = new_node
        new_video.save()

        # Add a complete node within an incomplete node to ensure it's excluded.
        new_video = create_node(
            {"kind_id": "video", "title": "Complete video", "children": []}
        )
        new_video.complete = True
        new_video.parent = new_node
        new_video.save()

        # Add a node with tags greater than 30 chars to ensure they get excluded.
        new_video = create_node(
            {
                "kind_id": "video",
                "tags": [
                    {"tag_name": "kolbasdasdasrissadasdwzxcztudio"},
                    {"tag_name": "kolbasdasdasrissadasdwzxcztudi"},
                    {"tag_name": "kolbasdasdasrissadasdwzxc"},
                ],
                "title": "kolibri tag test",
                "children": [],
            }
        )
        new_video.complete = True
        new_video.parent = self.content_channel.main_tree
        new_video.save()

        # Add a node to test completion criteria.
        extra_fields = {
            "options": {"completion_criteria": {"model": "time", "threshold": 20}}
        }
        new_video = create_node(
            {
                "kind_id": "video",
                "title": "Completion criteria test",
                "extra_fields": extra_fields,
                "children": [],
            }
        )
        new_video.complete = True
        new_video.parent = self.content_channel.main_tree
        new_video.save()

        # Add a node to test new style mastery models.
        extra_fields = {
            "options": {
                "completion_criteria": {
                    "model": "mastery",
                    "threshold": {
                        "m": 1,
                        "n": 2,
                        "mastery_model": exercises.M_OF_N,
                    },
                }
            }
        }
        current_exercise = cc.ContentNode.objects.filter(kind_id="exercise").first()

        new_exercise = create_node(
            {
                "kind_id": "exercise",
                "title": "Mastery test",
                "extra_fields": extra_fields,
            }
        )
        new_exercise.complete = True
        new_exercise.parent = current_exercise.parent
        new_exercise.save()

        bad_container = create_node(
            {"kind_id": "topic", "title": "Bad topic container", "children": []}
        )
        bad_container.complete = True
        bad_container.parent = self.content_channel.main_tree
        bad_container.save()

        # exercise without mastery model, but marked as complete
        broken_exercise = create_node(
            {"kind_id": "exercise", "title": "Bad mastery test", "extra_fields": {}}
        )
        broken_exercise.complete = True
        broken_exercise.parent = bad_container
        broken_exercise.save()

        thumbnail_data = create_studio_file(
            thumbnail_bytes, preset="exercise_thumbnail", ext="png"
        )
        file_obj = thumbnail_data["db_file"]
        file_obj.contentnode = new_exercise
        file_obj.save()
        for ai in current_exercise.assessment_items.all():
            ai.id = None
            ai.contentnode = new_exercise
            ai.save()

        legacy_extra_fields = {
            "mastery_model": exercises.M_OF_N,
            "randomize": True,
            "m": 1,
            "n": 2,
        }

        legacy_exercise = create_node(
            {
                "kind_id": "exercise",
                "title": "Legacy Mastery test",
                "extra_fields": legacy_extra_fields,
            }
        )
        legacy_exercise.complete = True
        legacy_exercise.parent = current_exercise.parent
        legacy_exercise.save()
        thumbnail_data = create_studio_file(
            thumbnail_bytes, preset="exercise_thumbnail", ext="png"
        )
        file_obj = thumbnail_data["db_file"]
        file_obj.contentnode = legacy_exercise
        file_obj.save()
        for ai in current_exercise.assessment_items.all():
            ai.id = None
            ai.contentnode = legacy_exercise
            ai.save()

        # Add an exercise with free response question to test QTI generation
        qti_exercise = create_node(
            {
                "kind_id": "exercise",
                "title": "QTI Free Response Exercise",
                "extra_fields": QTI_EXTRA_FIELDS,
            }
        )
        qti_exercise.complete = True
        qti_exercise.parent = current_exercise.parent
        qti_exercise.save()

        # Create a free response assessment item
        cc.AssessmentItem.objects.create(
            contentnode=qti_exercise,
            assessment_id=uuid.uuid4().hex,
            type=exercises.FREE_RESPONSE,
            question="What is the capital of France?",
            answers=json.dumps([{"answer": "Paris", "correct": True}]),
            hints=json.dumps([]),
            raw_data="{}",
            order=4,
            randomize=False,
        )

        for ai in current_exercise.assessment_items.all()[:2]:
            ai.id = None
            ai.contentnode = qti_exercise
            ai.save()

        # Native QTI item, no perseus_question present -> must route to QTI packaging
        native_qti_exercise = create_node(
            {
                "kind_id": "exercise",
                "title": "Native QTI Exercise",
                "extra_fields": QTI_EXTRA_FIELDS,
            }
        )
        native_qti_exercise.complete = True
        native_qti_exercise.parent = current_exercise.parent
        native_qti_exercise.save()
        cc.AssessmentItem.objects.create(
            contentnode=native_qti_exercise,
            assessment_id=uuid.uuid4().hex,
            type=exercises.QTI,
            question="",
            answers="[]",
            hints="[]",
            raw_data=VALID_CHOICE_ITEM,
            order=1,
            randomize=False,
        )

        native_qti_commented_exercise = create_node(
            {
                "kind_id": "exercise",
                "title": "Native QTI Commented Exercise",
                "extra_fields": QTI_EXTRA_FIELDS,
            }
        )
        native_qti_commented_exercise.complete = True
        native_qti_commented_exercise.parent = current_exercise.parent
        native_qti_commented_exercise.save()
        cc.AssessmentItem.objects.create(
            contentnode=native_qti_commented_exercise,
            assessment_id=uuid.uuid4().hex,
            type=exercises.QTI,
            question="",
            answers="[]",
            hints="[]",
            raw_data=COMMENTED_CHOICE_ITEM,
            order=1,
            randomize=False,
        )

        # Native QTI item whose interaction Perseus cannot express -> QTI only
        native_qti_unsupported_exercise = create_node(
            {
                "kind_id": "exercise",
                "title": "Native QTI Unsupported Exercise",
                "extra_fields": QTI_EXTRA_FIELDS,
            }
        )
        native_qti_unsupported_exercise.complete = True
        native_qti_unsupported_exercise.parent = current_exercise.parent
        native_qti_unsupported_exercise.save()
        cc.AssessmentItem.objects.create(
            contentnode=native_qti_unsupported_exercise,
            assessment_id=uuid.uuid4().hex,
            type=exercises.QTI,
            question="",
            answers="[]",
            hints="[]",
            raw_data=UNSUPPORTED_QTI_ITEM,
            order=1,
            randomize=False,
        )

        self._create_native_qti_exercise(
            "Native QTI Entity Exercise",
            [VALID_CHOICE_ITEM, ENTITY_CHOICE_ITEM],
            current_exercise.parent,
        )

        native_qti_string_entry_exercise = create_node(
            {
                "kind_id": "exercise",
                "title": "Native QTI String Entry Exercise",
                "extra_fields": QTI_EXTRA_FIELDS,
            }
        )
        native_qti_string_entry_exercise.complete = True
        native_qti_string_entry_exercise.parent = current_exercise.parent
        native_qti_string_entry_exercise.save()
        cc.AssessmentItem.objects.create(
            contentnode=native_qti_string_entry_exercise,
            assessment_id=uuid.uuid4().hex,
            type=exercises.QTI,
            question="",
            answers="[]",
            hints="[]",
            raw_data=STRING_ENTRY_QTI_ITEM,
            order=1,
            randomize=False,
        )

        legacy_no_perseus_exercise = create_node(
            {
                "kind_id": "exercise",
                "title": "Legacy No Perseus Exercise",
                "extra_fields": QTI_EXTRA_FIELDS,
            }
        )
        legacy_no_perseus_exercise.complete = True
        legacy_no_perseus_exercise.parent = current_exercise.parent
        legacy_no_perseus_exercise.save()
        legacy_items = [
            (exercises.SINGLE_SELECTION, [{"answer": "4", "correct": True}]),
            (
                exercises.MULTIPLE_SELECTION,
                [{"answer": "4", "correct": True}, {"answer": "2*2", "correct": True}],
            ),
            (
                "true_false",
                [{"answer": "True", "correct": True}, {"answer": "False"}],
            ),
            (exercises.INPUT_QUESTION, [{"answer": "4", "correct": True}]),
        ]
        for item_order, (item_type, answers) in enumerate(legacy_items, start=1):
            cc.AssessmentItem.objects.create(
                contentnode=legacy_no_perseus_exercise,
                assessment_id=uuid.uuid4().hex,
                type=item_type,
                question="What is 2+2?",
                answers=json.dumps(
                    [
                        {"correct": False, **answer, "order": order}
                        for order, answer in enumerate(answers, start=1)
                    ]
                ),
                hints=json.dumps([]),
                raw_data="{}",
                order=item_order,
                randomize=False,
            )

        # Only perseus_question items -> Perseus packaging only
        perseus_only_exercise = create_node(
            {
                "kind_id": "exercise",
                "title": "Perseus Only Exercise",
                "extra_fields": QTI_EXTRA_FIELDS,
            }
        )
        perseus_only_exercise.complete = True
        perseus_only_exercise.parent = current_exercise.parent
        perseus_only_exercise.save()
        cc.AssessmentItem.objects.create(
            contentnode=perseus_only_exercise,
            assessment_id=uuid.uuid4().hex,
            type=exercises.PERSEUS_QUESTION,
            question="",
            answers="[]",
            hints="[]",
            raw_data="{}",
            order=1,
            randomize=False,
        )

        # Perseus packaging with an input question that has no accepted answer
        perseus_answerless_input_exercise = create_node(
            {
                "kind_id": "exercise",
                "title": "Perseus Answerless Input Exercise",
                "extra_fields": QTI_EXTRA_FIELDS,
            }
        )
        perseus_answerless_input_exercise.complete = True
        perseus_answerless_input_exercise.parent = current_exercise.parent
        perseus_answerless_input_exercise.save()
        cc.AssessmentItem.objects.create(
            contentnode=perseus_answerless_input_exercise,
            assessment_id=uuid.uuid4().hex,
            type=exercises.PERSEUS_QUESTION,
            question="",
            answers="[]",
            hints="[]",
            raw_data="{}",
            order=1,
            randomize=False,
        )
        cc.AssessmentItem.objects.create(
            contentnode=perseus_answerless_input_exercise,
            assessment_id=uuid.uuid4().hex,
            type=exercises.INPUT_QUESTION,
            question="What is 2+3?",
            answers=json.dumps([{"answer": "", "correct": True, "order": 1}]),
            hints="[]",
            raw_data="{}",
            order=2,
            randomize=False,
        )

        # Dual-published: derivable native QTI item plus an answerless input question
        native_qti_answerless_input_exercise = create_node(
            {
                "kind_id": "exercise",
                "title": "Native QTI Answerless Input Exercise",
                "extra_fields": QTI_EXTRA_FIELDS,
            }
        )
        native_qti_answerless_input_exercise.complete = True
        native_qti_answerless_input_exercise.parent = current_exercise.parent
        native_qti_answerless_input_exercise.save()
        cc.AssessmentItem.objects.create(
            contentnode=native_qti_answerless_input_exercise,
            assessment_id=uuid.uuid4().hex,
            type=exercises.QTI,
            question="",
            answers="[]",
            hints="[]",
            raw_data=VALID_CHOICE_ITEM,
            order=1,
            randomize=False,
        )
        cc.AssessmentItem.objects.create(
            contentnode=native_qti_answerless_input_exercise,
            assessment_id=uuid.uuid4().hex,
            type=exercises.INPUT_QUESTION,
            question="What is 2+3?",
            answers=json.dumps([{"answer": "", "correct": True, "order": 1}]),
            hints="[]",
            raw_data="{}",
            order=2,
            randomize=False,
        )
        cc.AssessmentItem.objects.create(
            contentnode=native_qti_answerless_input_exercise,
            assessment_id=uuid.uuid4().hex,
            type=exercises.INPUT_QUESTION,
            question="What is 2+3?",
            answers=json.dumps([{"answer": "5", "correct": True, "order": 1}]),
            hints="[]",
            raw_data="{}",
            order=3,
            randomize=False,
        )
        cc.AssessmentItem.objects.create(
            contentnode=native_qti_answerless_input_exercise,
            assessment_id=uuid.uuid4().hex,
            type=exercises.INPUT_QUESTION,
            question="What is 2+3?",
            answers=json.dumps(
                [{"answer": ZERO_SIZE_IMAGE, "correct": True, "order": 1}]
            ),
            hints="[]",
            raw_data="{}",
            order=4,
            randomize=False,
        )

        mixed_perseus_qti_exercise = create_node(
            {
                "kind_id": "exercise",
                "title": "Perseus + Native QTI Mixed Exercise",
                "extra_fields": QTI_EXTRA_FIELDS,
            }
        )
        mixed_perseus_qti_exercise.complete = True
        mixed_perseus_qti_exercise.parent = current_exercise.parent
        mixed_perseus_qti_exercise.save()
        cc.AssessmentItem.objects.create(
            contentnode=mixed_perseus_qti_exercise,
            assessment_id=uuid.uuid4().hex,
            type=exercises.QTI,
            question="",
            answers="[]",
            hints="[]",
            raw_data=VALID_CHOICE_ITEM,
            order=1,
            randomize=False,
        )
        cc.AssessmentItem.objects.create(
            contentnode=mixed_perseus_qti_exercise,
            assessment_id=uuid.uuid4().hex,
            type=exercises.PERSEUS_QUESTION,
            question="",
            answers="[]",
            hints="[]",
            raw_data="{}",
            order=2,
            randomize=False,
        )

        # A node mixing a native QTI item with a legacy item -> both archives
        native_qti_legacy_mixed_exercise = create_node(
            {
                "kind_id": "exercise",
                "title": "Native QTI + Legacy Mixed Exercise",
                "extra_fields": QTI_EXTRA_FIELDS,
            }
        )
        native_qti_legacy_mixed_exercise.complete = True
        native_qti_legacy_mixed_exercise.parent = current_exercise.parent
        native_qti_legacy_mixed_exercise.save()
        cc.AssessmentItem.objects.create(
            contentnode=native_qti_legacy_mixed_exercise,
            assessment_id=uuid.uuid4().hex,
            type=exercises.QTI,
            question="",
            answers="[]",
            hints="[]",
            raw_data=VALID_CHOICE_ITEM,
            order=1,
            randomize=False,
        )
        cc.AssessmentItem.objects.create(
            contentnode=native_qti_legacy_mixed_exercise,
            assessment_id=uuid.uuid4().hex,
            type=exercises.INPUT_QUESTION,
            question="What is 2+2?",
            answers=json.dumps([{"answer": 4, "correct": True, "order": 1}]),
            hints=json.dumps([]),
            raw_data="{}",
            order=2,
            randomize=False,
        )

        # Mixed nodes with legacy input questions -> QTI only if Perseus can't
        # read an answer, so each unreadable answer needs a node of its own
        for answer in UNREADABLE_PERSEUS_INPUT_ANSWERS:
            self._create_mixed_exercise(
                f"Native QTI + Input {answer!r} Mixed Exercise",
                NATIVE_LEAD,
                [(exercises.INPUT_QUESTION, [answer])],
                current_exercise.parent,
            )
        self._create_mixed_exercise(
            "Native QTI + Readable Inputs Mixed Exercise",
            NATIVE_LEAD,
            READABLE_INPUTS,
            current_exercise.parent,
        )

        first_topic = self.content_channel.main_tree.get_descendants().first()

        # Add a publishable topic to ensure it does not inherit but that its children do
        new_node = create_node({"kind_id": "topic", "title": "Disinherited topic"})
        new_node.complete = True
        new_node.parent = first_topic
        new_node.save()

        new_video = create_node({"kind_id": "video", "title": "Inheriting video"})
        new_video.complete = True
        new_video.parent = new_node
        new_video.save()

        first_topic.language_id = "fr"

        first_topic.accessibility_labels = {
            accessibility_categories.AUDIO_DESCRIPTION: True,
        }
        first_topic.learning_activities = {
            learning_activities.WATCH: True,
        }
        first_topic.grade_levels = {
            levels.LOWER_SECONDARY: True,
        }
        first_topic.learner_needs = {
            needs.PRIOR_KNOWLEDGE: True,
        }
        first_topic.resource_types = {
            resource_type.LESSON_PLAN: True,
        }
        first_topic.categories = {
            subjects.MATHEMATICS: True,
        }
        first_topic.save()

        first_topic_first_child = first_topic.children.first()
        first_topic_first_child.language_id = "sw"
        first_topic_first_child.accessibility_labels = {
            accessibility_categories.CAPTIONS_SUBTITLES: True,
        }
        first_topic_first_child.categories = {
            subjects.ALGEBRA: True,
        }
        first_topic_first_child.learner_needs = {
            needs.FOR_BEGINNERS: True,
        }
        first_topic_first_child.learning_activities = {
            learning_activities.LISTEN: True,
        }
        first_topic_first_child.save()

        # Add a UNIT topic with directly attached assessment items
        unit_assessment_id_1 = uuid.uuid4().hex
        unit_assessment_id_2 = uuid.uuid4().hex
        unit_native_id = uuid.uuid4().hex
        unit_answerless_id = uuid.uuid4().hex
        unit_lo_id = uuid.uuid4().hex

        unit_topic = create_node(
            {"kind_id": "topic", "title": "Test Unit Topic", "children": []},
            parent=self.content_channel.main_tree,
        )
        unit_topic.extra_fields = {
            "options": {
                "modality": modalities.UNIT,
                "completion_criteria": {
                    "model": "mastery",
                    "threshold": {
                        "mastery_model": exercises.PRE_POST_TEST,
                        "pre_post_test": {
                            "assessment_item_ids": [
                                unit_assessment_id_1,
                                unit_assessment_id_2,
                                unit_native_id,
                                unit_answerless_id,
                            ],
                            "version_a_item_ids": [
                                unit_assessment_id_1,
                                unit_native_id,
                            ],
                            "version_b_item_ids": [
                                unit_assessment_id_2,
                                unit_answerless_id,
                            ],
                        },
                    },
                },
                "learning_objectives": [{"id": unit_lo_id, "text": "Add"}],
                "assessment_objectives": {
                    unit_assessment_id_1: [unit_lo_id],
                    unit_assessment_id_2: [unit_lo_id],
                    unit_native_id: [unit_lo_id],
                    unit_answerless_id: [unit_lo_id],
                },
            }
        }
        unit_topic.save()

        cc.AssessmentItem.objects.create(
            contentnode=unit_topic,
            assessment_id=unit_assessment_id_1,
            type=exercises.SINGLE_SELECTION,
            question="What is 2+2?",
            answers=json.dumps(
                [
                    {"answer": "4", "correct": True, "order": 1},
                    {"answer": "3", "correct": False, "order": 2},
                ]
            ),
            hints=json.dumps([]),
            raw_data="{}",
            order=1,
            randomize=False,
        )

        cc.AssessmentItem.objects.create(
            contentnode=unit_topic,
            assessment_id=unit_assessment_id_2,
            type=exercises.SINGLE_SELECTION,
            question="What is 3+3?",
            answers=json.dumps(
                [
                    {"answer": "6", "correct": True, "order": 1},
                    {"answer": "5", "correct": False, "order": 2},
                ]
            ),
            hints=json.dumps([]),
            raw_data="{}",
            order=2,
            randomize=False,
        )

        cc.AssessmentItem.objects.create(
            contentnode=unit_topic,
            assessment_id=unit_native_id,
            type=exercises.QTI,
            question="",
            answers="[]",
            hints="[]",
            raw_data=VALID_CHOICE_ITEM,
            order=3,
            randomize=False,
        )

        cc.AssessmentItem.objects.create(
            contentnode=unit_topic,
            assessment_id=unit_answerless_id,
            type=exercises.INPUT_QUESTION,
            question="What is 4+4?",
            answers=json.dumps([{"answer": "", "correct": True, "order": 1}]),
            hints=json.dumps([]),
            raw_data="{}",
            order=4,
            randomize=False,
        )

        # Add a LESSON child topic under the UNIT with a video child
        lesson_topic = create_node(
            {
                "kind_id": "topic",
                "title": "Test Lesson Topic",
                "children": [
                    {"kind_id": "video", "title": "Unit Lesson Video", "children": []},
                ],
            },
            parent=unit_topic,
        )
        lesson_topic.extra_fields = {"options": {"modality": modalities.LESSON}}
        lesson_topic.save()

        document_kind, _ = cc.ContentKind.objects.get_or_create(
            kind=content_kinds.DOCUMENT
        )
        large_file_node = cc.ContentNode(
            kind=document_kind,
            parent=self.content_channel.main_tree,
            title="Large file node",
            node_id=uuid.uuid4(),
            content_id=uuid.uuid4(),
            sort_order=1,
            complete=True,
        )
        large_file_node.save()

        large_db_file = create_studio_file(
            b"large file body", preset="document", ext="pdf"
        )["db_file"]
        large_db_file.file_size = LARGE_FILE_SIZE
        large_db_file.contentnode = large_file_node
        large_db_file.save()
        self.large_file_checksum = large_db_file.checksum

        set_channel_icon_encoding(self.content_channel)
        self.tempdb = create_content_database(
            self.content_channel, True, self.admin_user.id, True
        )

        set_active_content_database(self.tempdb)

    def test_channel_rootnode_data(self):
        channel = kolibri_models.ChannelMetadata.objects.first()
        self.assertEqual(channel.root_pk, channel.root_id)

    def test_channel_version_data(self):
        channel = kolibri_models.ChannelMetadata.objects.first()
        self.assertEqual(channel.min_schema_version, MIN_SCHEMA_VERSION)

    def test_contentnode_license_data(self):
        nodes = kolibri_models.ContentNode.objects.all()
        assert nodes.count() > 0
        for node in nodes:
            if node.license:
                self.assertEqual(node.license_name, node.license.license_name)
                self.assertEqual(
                    node.license_description, node.license.license_description
                )

    def test_contentnode_incomplete_not_published(self):
        kolibri_nodes = kolibri_models.ContentNode.objects.all()
        assert kolibri_nodes.count() > 0
        channel_nodes = self.content_channel.main_tree.get_descendants()
        complete_nodes = channel_nodes.filter(complete=True)
        incomplete_nodes = channel_nodes.filter(complete=False)

        assert complete_nodes.count() > 0
        assert incomplete_nodes.count() > 0

        for node in complete_nodes:
            # Skip nodes that are known to fail validation and not be published:
            # - "Bad mastery test" exercise has no mastery model (checked separately below)
            if node.title == "Bad mastery test":
                continue
            # if a parent node is incomplete, this node is excluded as well.
            if node.get_ancestors().filter(complete=False).count() == 0:
                assert kolibri_nodes.filter(pk=node.node_id).count() == 1
            else:
                assert kolibri_nodes.filter(pk=node.node_id).count() == 0

        for node in incomplete_nodes:
            assert kolibri_nodes.filter(pk=node.node_id).count() == 0

        # bad exercise node should not be published (technically incomplete)
        assert (
            kolibri_models.ContentNode.objects.filter(title="Bad mastery test").count()
            == 0
        )

    def test_tags_greater_than_30_excluded(self):
        tag_node = kolibri_models.ContentNode.objects.filter(
            title="kolibri tag test"
        ).first()
        published_tags = tag_node.tags.all()

        assert published_tags.count() == 2
        for t in published_tags:
            assert len(t.tag_name) <= 30

    def test_duration_override_on_completion_criteria_time(self):
        completion_criteria_node = kolibri_models.ContentNode.objects.filter(
            title="Completion criteria test"
        ).first()
        non_completion_criteria_node = kolibri_models.ContentNode.objects.filter(
            title="kolibri tag test"
        ).first()

        assert completion_criteria_node.duration == 20
        assert non_completion_criteria_node.duration == 100

    def test_completion_criteria_set(self):
        completion_criteria_node = kolibri_models.ContentNode.objects.filter(
            title="Completion criteria test"
        ).first()

        self.assertEqual(
            completion_criteria_node.options["completion_criteria"],
            {"model": "time", "threshold": 20},
        )

    def test_contentnode_channel_id_data(self):
        channel = kolibri_models.ChannelMetadata.objects.first()
        nodes = kolibri_models.ContentNode.objects.all()
        assert nodes.count() > 0
        for node in nodes:
            self.assertEqual(node.channel_id, channel.id)

    def test_contentnode_file_checksum_data(self):
        files = kolibri_models.File.objects.all()
        assert files.count() > 0
        for file in files:
            self.assertEqual(file.checksum, file.local_file_id)

    def test_contentnode_file_extension_data(self):
        files = kolibri_models.File.objects.all()
        assert files.count() > 0
        for file in files.prefetch_related("local_file"):
            self.assertEqual(file.extension, file.local_file.extension)

    def test_contentnode_file_size_data(self):
        files = kolibri_models.File.objects.all()
        assert files.count() > 0
        for file in files.prefetch_related("local_file"):
            self.assertEqual(file.file_size, file.local_file.file_size)

    def test_localfile_file_size_bigint_matches_small_files(self):
        # Files that fit in 32 bits write the same value to both columns.
        local_files = kolibri_models.LocalFile.objects.exclude(
            pk=self.large_file_checksum
        )
        assert local_files.count() > 0
        for local_file in local_files:
            self.assertEqual(local_file.file_size_bigint, local_file.file_size)

    def test_localfile_large_file_size_bigint(self):
        # Kolibri's LocalFile.file_size is still 32-bit, so a >2.1 GB size is
        # exported to the bigint shadow only.
        local_file = kolibri_models.LocalFile.objects.get(pk=self.large_file_checksum)
        self.assertEqual(local_file.file_size_bigint, LARGE_FILE_SIZE)
        self.assertIsNone(local_file.file_size)

    def test_file_included_presets_renderable(self):
        # Every non-supplementary (renderable) exported file carries its own
        # preset bit. A QTI package embedding raw Perseus questions additionally
        # sets the exercise bit (see test_mixed_qti_file_included_presets); no
        # other file is augmented.
        files = kolibri_models.File.objects.filter(supplementary=False)
        assert files.count() > 0
        exercise_bit = 2 ** RENDERABLE_PRESETS_ORDER.index(format_presets.EXERCISE)
        for file in files:
            own_bit = 2 ** RENDERABLE_PRESETS_ORDER.index(file.preset)
            if file.preset == format_presets.QTI_ZIP:
                self.assertIn(file.included_presets, (own_bit, own_bit | exercise_bit))
            else:
                self.assertEqual(file.included_presets, own_bit)

    def test_file_included_presets_supplementary_null(self):
        # Supplementary files (e.g. thumbnails) leave included_presets NULL.
        files = kolibri_models.File.objects.filter(supplementary=True)
        assert files.count() > 0
        for file in files:
            self.assertIsNone(file.included_presets)

    def test_mixed_qti_file_included_presets(self):
        # A mixed Perseus + native QTI package embeds raw Perseus questions as
        # custom interactions, so its qti File must also flag the exercise
        # (Perseus) renderer via included_presets = qti | exercise.
        qti_bit = 2 ** RENDERABLE_PRESETS_ORDER.index(format_presets.QTI_ZIP)
        exercise_bit = 2 ** RENDERABLE_PRESETS_ORDER.index(format_presets.EXERCISE)

        mixed_node = kolibri_models.ContentNode.objects.get(
            title="Perseus + Native QTI Mixed Exercise"
        )
        mixed_qti_file = kolibri_models.File.objects.get(
            contentnode=mixed_node, preset=format_presets.QTI_ZIP
        )
        self.assertEqual(mixed_qti_file.included_presets, qti_bit | exercise_bit)

        # A native-QTI-only node embeds no Perseus questions, so its qti File
        # keeps only the qti bit (guards against over-tagging).
        native_node = kolibri_models.ContentNode.objects.get(
            title="Native QTI Exercise"
        )
        native_qti_file = kolibri_models.File.objects.get(
            contentnode=native_node, preset=format_presets.QTI_ZIP
        )
        self.assertEqual(native_qti_file.included_presets, qti_bit)

    def test_channel_icon_encoding(self):
        self.assertIsNotNone(self.content_channel.icon_encoding)

    def test_assessment_metadata(self):
        for i, exercise in enumerate(
            kolibri_models.ContentNode.objects.filter(kind="exercise")
        ):
            asm = exercise.assessmentmetadata.first()
            self.assertTrue(isinstance(asm.assessment_item_ids, list))
            mastery = asm.mastery_model
            self.assertTrue(isinstance(mastery, dict))
            self.assertEqual(
                mastery["type"], exercises.DO_ALL if i == 0 else exercises.M_OF_N
            )
            self.assertEqual(mastery["m"], 3 if i == 0 else 1)
            self.assertEqual(mastery["n"], 3 if i == 0 else 2)

    def test_inherited_language(self):
        first_topic_node_id = (
            self.content_channel.main_tree.get_descendants().first().node_id
        )
        for child in kolibri_models.ContentNode.objects.filter(
            parent_id=first_topic_node_id
        )[1:]:
            if child.kind == "topic":
                self.assertEqual(child.lang_id, self.content_channel.language_id)
                self.assertEqual(child.children.first().lang_id, "fr")
            else:
                self.assertEqual(child.lang_id, "fr")

    def test_inherited_language_no_overwrite(self):
        first_topic_node_id = (
            self.content_channel.main_tree.get_descendants().first().node_id
        )
        first_child = kolibri_models.ContentNode.objects.filter(
            parent_id=first_topic_node_id
        ).first()
        self.assertEqual(first_child.lang_id, "sw")

    def test_inherited_category(self):
        first_topic_node_id = (
            self.content_channel.main_tree.get_descendants().first().node_id
        )
        for child in kolibri_models.ContentNode.objects.filter(
            parent_id=first_topic_node_id
        )[1:]:
            if child.kind == "topic":
                self.assertIsNone(child.categories)
                self.assertEqual(
                    child.children.first().categories, subjects.MATHEMATICS
                )
            else:
                self.assertEqual(child.categories, subjects.MATHEMATICS)

    def test_inherited_category_no_overwrite(self):
        first_topic_node_id = (
            self.content_channel.main_tree.get_descendants().first().node_id
        )
        first_child = kolibri_models.ContentNode.objects.filter(
            parent_id=first_topic_node_id
        ).first()
        self.assertEqual(first_child.categories, subjects.ALGEBRA)

    def test_inherited_needs(self):
        first_topic_node_id = (
            self.content_channel.main_tree.get_descendants().first().node_id
        )
        for child in kolibri_models.ContentNode.objects.filter(
            parent_id=first_topic_node_id
        )[1:]:
            if child.kind == "topic":
                self.assertIsNone(child.learner_needs)
                self.assertEqual(
                    child.children.first().learner_needs, needs.PRIOR_KNOWLEDGE
                )
            else:
                self.assertEqual(child.learner_needs, needs.PRIOR_KNOWLEDGE)

    def test_inherited_needs_no_overwrite(self):
        first_topic_node_id = (
            self.content_channel.main_tree.get_descendants().first().node_id
        )
        first_child = kolibri_models.ContentNode.objects.filter(
            parent_id=first_topic_node_id
        ).first()
        self.assertEqual(first_child.learner_needs, needs.FOR_BEGINNERS)

    def test_topics_no_accessibility_label(self):
        first_topic_node_id = (
            self.content_channel.main_tree.get_descendants().first().node_id
        )
        topic = kolibri_models.ContentNode.objects.get(id=first_topic_node_id)
        self.assertIsNone(topic.accessibility_labels)

    def test_child_no_inherit_accessibility_label(self):
        first_topic_node_id = (
            self.content_channel.main_tree.get_descendants().first().node_id
        )
        first_child = kolibri_models.ContentNode.objects.filter(
            parent_id=first_topic_node_id
        ).first()
        # Should only be the learning activities we set on the child directly, not any parent ones.
        self.assertEqual(
            first_child.accessibility_labels,
            accessibility_categories.CAPTIONS_SUBTITLES,
        )

    def test_inherited_grade_levels(self):
        first_topic_node_id = (
            self.content_channel.main_tree.get_descendants().first().node_id
        )
        for child in kolibri_models.ContentNode.objects.filter(
            parent_id=first_topic_node_id
        ):
            if child.kind == "topic":
                self.assertIsNone(child.grade_levels)
                self.assertEqual(
                    child.children.first().grade_levels, levels.LOWER_SECONDARY
                )
            else:
                self.assertEqual(child.grade_levels, levels.LOWER_SECONDARY)

    def test_inherited_resource_types(self):
        first_topic_node_id = (
            self.content_channel.main_tree.get_descendants().first().node_id
        )
        for child in kolibri_models.ContentNode.objects.filter(
            parent_id=first_topic_node_id
        ):
            if child.kind == "topic":
                self.assertIsNone(child.resource_types)
                self.assertEqual(
                    child.children.first().resource_types, resource_type.LESSON_PLAN
                )
            else:
                self.assertEqual(child.resource_types, resource_type.LESSON_PLAN)

    def test_topics_no_learning_activity(self):
        first_topic_node_id = (
            self.content_channel.main_tree.get_descendants().first().node_id
        )
        topic = kolibri_models.ContentNode.objects.get(id=first_topic_node_id)
        self.assertIsNone(topic.learning_activities)

    def test_child_no_inherit_learning_activity(self):
        first_topic_node_id = (
            self.content_channel.main_tree.get_descendants().first().node_id
        )
        first_child = kolibri_models.ContentNode.objects.filter(
            parent_id=first_topic_node_id
        ).first()
        # Should only be the learning activities we set on the child directly, not any parent ones.
        self.assertEqual(first_child.learning_activities, learning_activities.LISTEN)

    def test_publish_no_modify_exercise_extra_fields(self):
        exercise = cc.ContentNode.objects.get(title="Mastery test")
        self.assertEqual(
            exercise.extra_fields["options"]["completion_criteria"]["threshold"],
            {
                "m": 1,
                "n": 2,
                "mastery_model": exercises.M_OF_N,
            },
        )
        published_exercise = kolibri_models.ContentNode.objects.get(
            title="Mastery test"
        )
        self.assertEqual(
            published_exercise.options["completion_criteria"]["threshold"],
            {
                "m": 1,
                "n": 2,
                "mastery_model": exercises.M_OF_N,
            },
        )

    def test_publish_no_modify_legacy_exercise_extra_fields(self):
        current_exercise = cc.ContentNode.objects.get(title="Legacy Mastery test")
        self.assertEqual(
            current_exercise.extra_fields,
            {"mastery_model": exercises.M_OF_N, "randomize": True, "m": 1, "n": 2},
        )

    def test_qti_exercise_generates_qti_archive(self):
        """Test that exercises with free response questions generate QTI archive files."""
        qti_exercise = cc.ContentNode.objects.get(title="QTI Free Response Exercise")

        # Check that a QTI archive file was created
        qti_files = qti_exercise.files.filter(preset_id=format_presets.QTI_ZIP)
        self.assertEqual(
            qti_files.count(),
            1,
            "QTI exercise should have exactly one QTI archive file",
        )

        qti_file = qti_files.first()
        self.assertIsNotNone(
            qti_file.file_on_disk, "QTI file should have file_on_disk content"
        )
        self.assertTrue(
            qti_file.original_filename.endswith(".zip"),
            "QTI file should be a zip archive",
        )
        self.assertFalse(
            qti_exercise.files.filter(preset_id=format_presets.EXERCISE).exists()
        )

    def test_native_qti_choice_item_publishes_both_archives(self):
        node = cc.ContentNode.objects.get(title="Native QTI Exercise")
        self.assertTrue(node.files.filter(preset_id=format_presets.QTI_ZIP).exists())
        self.assertTrue(node.files.filter(preset_id=format_presets.EXERCISE).exists())

    def test_native_qti_commented_item_publishes_qti_zip(self):
        node = cc.ContentNode.objects.get(title="Native QTI Commented Exercise")
        qti_file = node.files.get(preset_id=format_presets.QTI_ZIP)
        with qti_file.file_on_disk.open("rb") as file_handle:
            archive = zipfile.ZipFile(file_handle)
            item_xml = [
                archive.read(name)
                for name in archive.namelist()
                if name.startswith("items/") and name.endswith(".xml")
            ]
        self.assertEqual(len(item_xml), 1)
        self.assertIn(b"<!-- note -->", item_xml[0])
        self.assertTrue(validate_qti_item(item_xml[0]).is_valid)

    def test_native_qti_commented_item_derives_same_perseus_content(self):
        def item_contents(title):
            node = cc.ContentNode.objects.get(title=title)
            exercise_file = node.files.get(preset_id=format_presets.EXERCISE)
            with exercise_file.file_on_disk.open("rb") as file_handle:
                archive = zipfile.ZipFile(file_handle)
                return [
                    json.loads(archive.read(name))
                    for name in archive.namelist()
                    if name.endswith(".json") and name != "exercise.json"
                ]

        commented = item_contents("Native QTI Commented Exercise")
        self.assertTrue(commented)
        self.assertEqual(commented, item_contents("Native QTI Exercise"))

    def test_native_qti_perseus_ids_match_assessment_metadata(self):
        """The derived Perseus item JSON filenames must equal the ids recorded
        in the published node's ``AssessmentMetaData.assessment_item_ids`` (the
        QTI manifest ``K``-ids), so older Kolibri resolves the derived items."""
        node = cc.ContentNode.objects.get(title="Native QTI Exercise")
        item_stems, _ = _read_perseus_archive(node)

        published_node = kolibri_models.ContentNode.objects.get(
            title="Native QTI Exercise"
        )
        assessment_item_ids = set(
            published_node.assessmentmetadata.first().assessment_item_ids
        )

        self.assertTrue(item_stems)
        self.assertEqual(item_stems, assessment_item_ids)

    def test_mixed_native_legacy_perseus_ids_match_assessment_metadata(self):
        """Older Kolibri looks up legacy items by the QTI manifest id too."""
        self._assert_archive_ids_match_assessment_metadata(
            "Native QTI + Legacy Mixed Exercise", 2
        )

    def test_published_numeric_inputs_have_answers(self):
        perseus_published = cc.ContentNode.objects.filter(
            files__preset_id=format_presets.EXERCISE
        )
        mixed_answers = {}
        for node in perseus_published:
            for name, answers in self._numeric_input_answers(node):
                with self.subTest(node=node.title, item=name):
                    self.assertTrue(answers)
                mixed_answers.setdefault(node.title, []).append(answers)

        expected = {
            "Native QTI + Legacy Mixed Exercise": [[4]],
            "Native QTI + Readable Inputs Mixed Exercise": [
                values for _, values in READABLE_PERSEUS_INPUT_ANSWERS
            ],
            "Legacy No Perseus Exercise": [[4]],
        }
        for title, answers in expected.items():
            with self.subTest(node=title):
                self.assertCountEqual(mixed_answers.get(title), answers)

    def test_native_qti_item_declares_the_node_language(self):
        """The editor has no language of its own to write, so publishing supplies it.

        The other two paths through the same generator stamp the node's language as they
        build their items; this asserts the raw_data path does not ship items that declare
        no language, which a package would otherwise mix with ones that do.
        """
        node = cc.ContentNode.objects.get(title="Native QTI Exercise")
        qti_file = node.files.get(preset_id=format_presets.QTI_ZIP)
        with qti_file.file_on_disk.open("rb") as file_handle:
            archive = zipfile.ZipFile(file_handle)
            item_names = [
                name
                for name in archive.namelist()
                if name.startswith("items/") and name.endswith(".xml")
            ]
            self.assertTrue(item_names)
            for name in item_names:
                root = parse_qti_xml(archive.read(name)).getroot()
                self.assertEqual(
                    root.get("{http://www.w3.org/XML/1998/namespace}lang"),
                    node.language.lang_code if node.language else "en",
                )

    def test_native_qti_unsupported_interaction_publishes_qti_only(self):
        node = cc.ContentNode.objects.get(title="Native QTI Unsupported Exercise")
        self.assertTrue(node.files.filter(preset_id=format_presets.QTI_ZIP).exists())
        self.assertFalse(node.files.filter(preset_id=format_presets.EXERCISE).exists())

    def test_native_qti_entity_item_is_left_out_of_both_archives(self):
        title = "Native QTI Entity Exercise"
        self._assert_archive_ids_match_assessment_metadata(title, 1)
        node = cc.ContentNode.objects.get(title=title)
        self.assertEqual(self._read_qti_manifest_ids(node), ["item_1"])

    def test_native_qti_string_entry_publishes_qti_only(self):
        node = cc.ContentNode.objects.get(title="Native QTI String Entry Exercise")
        self.assertTrue(node.files.filter(preset_id=format_presets.QTI_ZIP).exists())
        self.assertFalse(node.files.filter(preset_id=format_presets.EXERCISE).exists())

    def test_mixed_native_unreadable_input_publishes_qti_only(self):
        for answer in UNREADABLE_PERSEUS_INPUT_ANSWERS:
            with self.subTest(answer=answer):
                node = cc.ContentNode.objects.get(
                    title=f"Native QTI + Input {answer!r} Mixed Exercise"
                )
                self.assertTrue(
                    node.files.filter(preset_id=format_presets.QTI_ZIP).exists()
                )
                self.assertFalse(
                    node.files.filter(preset_id=format_presets.EXERCISE).exists()
                )

    def test_legacy_items_without_perseus_question_publish_both_archives(self):
        self._assert_archive_ids_match_assessment_metadata(
            "Legacy No Perseus Exercise", 4
        )

    def test_perseus_question_item_routes_to_perseus_packaging(self):
        node = cc.ContentNode.objects.get(title="Perseus Only Exercise")
        self.assertTrue(node.files.filter(preset_id=format_presets.EXERCISE).exists())
        self.assertFalse(node.files.filter(preset_id=format_presets.QTI_ZIP).exists())

    def test_answerless_input_left_out_of_perseus_archive_and_metadata(self):
        title = "Perseus Answerless Input Exercise"
        node = cc.ContentNode.objects.get(title=title)
        perseus_id = node.assessment_items.get(
            type=exercises.PERSEUS_QUESTION
        ).assessment_id
        self.assertFalse(node.files.filter(preset_id=format_presets.QTI_ZIP).exists())
        item_stems, exercise_data = _read_perseus_archive(node)
        self.assertEqual(item_stems, {perseus_id})
        self.assertEqual(exercise_data["all_assessment_items"], [perseus_id])

        published_node = kolibri_models.ContentNode.objects.get(title=title)
        self.assertEqual(
            published_node.assessmentmetadata.first().assessment_item_ids,
            [perseus_id],
        )

    def test_unchanged_republish_metadata_leaves_out_answerless_input(self):
        # An unchanged node keeps its archive, which may predate the skip.
        title = "Perseus Answerless Input Exercise"
        node = cc.ContentNode.objects.get(title=title)
        all_ids = self._assessment_ids(node)
        perseus_id = node.assessment_items.get(
            type=exercises.PERSEUS_QUESTION
        ).assessment_id
        self._store_archive(node, format_presets.EXERCISE, all_ids)

        self._republish_unchanged(node)

        self.assertEqual(self._published_item_ids(title), [perseus_id])

    def test_unchanged_republish_rebuilds_hex_id_perseus_archive(self):
        title = "Legacy No Perseus Exercise"
        node = cc.ContentNode.objects.get(title=title)
        hex_ids = self._assessment_ids(node)
        node.files.all().delete()
        self._store_archive(node, format_presets.EXERCISE, hex_ids)

        self._republish_unchanged(node)

        self._assert_archive_ids_match_assessment_metadata(title, 4)

    def test_answerless_input_left_out_of_dual_published_archives(self):
        title = "Native QTI Answerless Input Exercise"
        node = cc.ContentNode.objects.get(title=title)
        answerless_ids = node.assessment_items.filter(
            type=exercises.INPUT_QUESTION, order__in=[2, 4]
        ).values_list("assessment_id", flat=True)
        item_stems, exercise_data = _read_perseus_archive(node)
        self.assertEqual(len(item_stems), 2)
        for answerless_id in answerless_ids:
            self.assertNotIn(hex_to_qti_id(answerless_id), item_stems)
        self.assertEqual(set(exercise_data["all_assessment_items"]), item_stems)

        published_node = kolibri_models.ContentNode.objects.get(title=title)
        self.assertEqual(
            set(published_node.assessmentmetadata.first().assessment_item_ids),
            item_stems,
        )

    def test_mixed_perseus_and_native_qti_publishes_both_archives(self):
        self._assert_archive_ids_match_assessment_metadata(
            "Perseus + Native QTI Mixed Exercise", 2
        )

    def test_qti_archive_contains_manifest_and_assessment_ids(self):

        published_qti_exercise = kolibri_models.ContentNode.objects.get(
            title="QTI Free Response Exercise"
        )
        assessment_ids = (
            published_qti_exercise.assessmentmetadata.first().assessment_item_ids
        )

        # Should have exactly one assessment ID corresponding to our free response question
        self.assertEqual(
            len(assessment_ids), 3, "Should have exactly three assessment IDs"
        )

        # The assessment ID should match the one from our assessment item
        qti_exercise = cc.ContentNode.objects.get(title="QTI Free Response Exercise")
        for i, ai in enumerate(qti_exercise.assessment_items.order_by("order")):
            self.assertEqual(assessment_ids[i], hex_to_qti_id(ai.assessment_id))

    def test_unit_topic_publishes_with_exercise_zip(self):
        """Test that a TOPIC node with UNIT modality gets its directly
        attached assessment items compiled into a zip file during publishing."""
        unit_topic = cc.ContentNode.objects.get(title="Test Unit Topic")

        unit_files = cc.File.objects.filter(
            contentnode=unit_topic,
            preset_id=format_presets.QTI_ZIP,
        )
        self.assertEqual(
            unit_files.count(),
            1,
            "UNIT topic should have exactly one QTI archive file",
        )

        # Assert NO assessment metadata in Kolibri export for UNIT topics
        # UNIT topics store assessment config in options/completion_criteria instead
        published_unit = kolibri_models.ContentNode.objects.get(title="Test Unit Topic")
        self.assertFalse(
            published_unit.assessmentmetadata.exists(),
            "UNIT topic should NOT have assessment metadata",
        )

    def test_unit_pre_post_test_lists_package_ids(self):
        unit_topic = cc.ContentNode.objects.get(title="Test Unit Topic")
        first, second = (
            hex_to_qti_id(item.assessment_id)
            for item in unit_topic.assessment_items.filter(
                type=exercises.SINGLE_SELECTION
            ).order_by("order")
        )
        published = kolibri_models.ContentNode.objects.get(title="Test Unit Topic")
        pre_post_test = published.options["completion_criteria"]["threshold"][
            "pre_post_test"
        ]
        item_stems, _ = _read_perseus_archive(unit_topic)
        for key, expected in (
            ("assessment_item_ids", [first, second, "item_1"]),
            ("version_a_item_ids", [first, "item_1"]),
            ("version_b_item_ids", [second]),
        ):
            with self.subTest(key=key):
                self.assertEqual(pre_post_test[key], expected)
                self.assertLessEqual(set(expected), item_stems)
        self.assertEqual(
            pre_post_test["assessment_item_ids"],
            self._read_qti_manifest_ids(unit_topic),
        )
        self.assertEqual(
            set(published.options["assessment_objectives"]),
            set(pre_post_test["assessment_item_ids"]),
        )


class ExerciseArchiveRoutingTestCase(ExportChannelTestBase):
    def setUp(self):
        super().setUp()
        self.content_channel = channel()
        parent = self.content_channel.main_tree

        for answer in UNREADABLE_PERSEUS_INPUT_ANSWERS:
            self._create_mixed_exercise(
                f"Perseus + Input {answer!r} Exercise",
                PERSEUS_LEAD,
                [(exercises.INPUT_QUESTION, [answer])],
                parent,
            )
        self._create_mixed_exercise(
            "Perseus + Readable Inputs Exercise", PERSEUS_LEAD, READABLE_INPUTS, parent
        )
        self._create_mixed_exercise(
            "Perseus + Free Response Exercise",
            PERSEUS_LEAD,
            [(exercises.FREE_RESPONSE, ["Paris"])],
            parent,
        )
        self._create_native_qti_exercise(
            "Native QTI Unreadable Floats Exercise",
            [
                VALID_CHOICE_ITEM,
                _text_item("single", ["42", "1/2"], identifier="item_text_mixed"),
            ]
            + [
                _text_item("single", [answer], identifier=f"item_text_{index}")
                for index, answer in enumerate(UNREADABLE_NATIVE_FLOAT_ANSWERS)
            ],
            parent,
        )

        self._create_mixed_exercise(
            "Native QTI + Unconvertible Items Exercise",
            NATIVE_LEAD,
            [
                (exercises.INPUT_QUESTION, [answer])
                for answer in UNCONVERTIBLE_INPUT_ANSWERS
            ],
            parent,
        )
        self._create_mixed_exercise(
            "Native QTI + JSON Number Choice Exercise",
            NATIVE_LEAD,
            [(exercises.MULTIPLE_SELECTION, [0, 1])],
            parent,
        )
        exercise = self._create_mixed_exercise(
            "Perseus + Non Hex Items Exercise",
            PERSEUS_LEAD,
            [(exercises.INPUT_QUESTION, ["Sphere"])] * 2,
            parent,
        )
        for order in (1, 2):
            exercise.assessment_items.filter(order=order).update(
                assessment_id=f"nonhex-id-{order}"
            )
        exercise = self._create_mixed_exercise(
            "Native QTI + Non Hex Input Exercise",
            NATIVE_LEAD,
            [(exercises.INPUT_QUESTION, ["4"])],
            parent,
        )
        exercise.assessment_items.filter(order=2).update(assessment_id="nonhex-id")
        self._create_mixed_exercise(
            CONTROL_CHARACTER_TITLE,
            NATIVE_LEAD,
            [(exercises.INPUT_QUESTION, ["Sphere"])],
            parent,
        )
        self._create_native_qti_exercise(
            "Native QTI Clashing Unsupported Exercise",
            [VALID_CHOICE_ITEM, UNSUPPORTED_QTI_ITEM, UNSUPPORTED_QTI_ITEM],
            parent,
        )

        set_channel_icon_encoding(self.content_channel)
        self.tempdb = create_content_database(
            self.content_channel, True, self.admin_user.id, True
        )
        set_active_content_database(self.tempdb)

    def test_native_unreadable_float_entry_left_out_of_both_archives(self):
        title = "Native QTI Unreadable Floats Exercise"
        self._assert_archive_ids_match_assessment_metadata(title, 1)
        node = cc.ContentNode.objects.get(title=title)
        self.assertEqual(self._read_qti_manifest_ids(node), ["item_1"])
        for item in node.assessment_items.all():
            self.assertTrue(validate_qti_item(item.raw_data).is_valid)

    def test_perseus_with_unreadable_input_publishes_qti_only(self):
        qti_bit = 2 ** RENDERABLE_PRESETS_ORDER.index(format_presets.QTI_ZIP)
        exercise_bit = 2 ** RENDERABLE_PRESETS_ORDER.index(format_presets.EXERCISE)
        for answer in UNREADABLE_PERSEUS_INPUT_ANSWERS:
            title = f"Perseus + Input {answer!r} Exercise"
            with self.subTest(answer=answer):
                node = cc.ContentNode.objects.get(title=title)
                self._assert_publishes_qti_only(title, self._legacy_qti_ids(node))
                published_qti_file = kolibri_models.File.objects.get(
                    contentnode__title=title, preset=format_presets.QTI_ZIP
                )
                self.assertEqual(
                    published_qti_file.included_presets, qti_bit | exercise_bit
                )

    def _assert_publishes_qti_only(self, title, expected_ids):
        node = cc.ContentNode.objects.get(title=title)
        self.assertFalse(node.files.filter(preset_id=format_presets.EXERCISE).exists())
        self.assertEqual(self._read_qti_manifest_ids(node), expected_ids)
        self.assertEqual(self._published_item_ids(title), expected_ids)

    def test_unconvertible_items_are_left_out_of_qti_package(self):
        self._assert_publishes_qti_only(
            "Native QTI + Unconvertible Items Exercise", ["item_1"]
        )

    def test_control_character_in_title_keeps_legacy_item(self):
        node = cc.ContentNode.objects.get(title=CONTROL_CHARACTER_TITLE)
        item_id = hex_to_qti_id(node.assessment_items.get(order=2).assessment_id)
        self._assert_publishes_qti_only(CONTROL_CHARACTER_TITLE, ["item_1", item_id])
        self.assertEqual(
            self._read_qti_item(node, item_id).get("title"), "Control Character 2"
        )

    def test_json_number_choices_ship_in_both_archives(self):
        node = cc.ContentNode.objects.get(
            title="Native QTI + JSON Number Choice Exercise"
        )
        choice_id = hex_to_qti_id(node.assessment_items.get(order=2).assessment_id)
        choices = [
            "".join(choice.itertext()).strip()
            for choice in self._read_qti_item(node, choice_id).iter(
                "{*}qti-simple-choice"
            )
        ]
        self.assertEqual(choices, ["0", "1"])
        with _open_archive(node, format_presets.EXERCISE) as archive:
            item = json.loads(archive.read(f"{choice_id}.json"))
        perseus_choices = item["question"]["widgets"]["radio 1"]["options"]["choices"]
        self.assertEqual([choice["content"] for choice in perseus_choices], ["0", "1"])

    def test_non_hex_items_are_left_out_of_qti_package(self):
        title = "Perseus + Non Hex Items Exercise"
        node = cc.ContentNode.objects.get(title=title)
        hex_id = node.assessment_items.get(order=3).assessment_id
        self._assert_publishes_qti_only(title, [hex_to_qti_id(hex_id)])

    def test_non_hex_item_is_left_out_of_dual_published_archives(self):
        self._assert_archive_ids_match_assessment_metadata(
            "Native QTI + Non Hex Input Exercise", 1
        )

    def test_clashing_unsupported_items_do_not_cost_the_perseus_archive(self):
        self._assert_archive_ids_match_assessment_metadata(
            "Native QTI Clashing Unsupported Exercise", 1
        )

    def test_perseus_with_free_response_publishes_qti_only(self):
        title = "Perseus + Free Response Exercise"
        node = cc.ContentNode.objects.get(title=title)
        self._assert_publishes_qti_only(title, self._legacy_qti_ids(node))

    def test_unchanged_republish_rebuilds_perseus_archive_when_qti_dropped(self):
        title = "Perseus + Readable Inputs Exercise"
        node = cc.ContentNode.objects.get(title=title)
        hex_ids = self._assessment_ids(node)
        qti_ids = self._legacy_qti_ids(node)
        self._store_archive(node, format_presets.EXERCISE, qti_ids)
        self._store_archive(node, format_presets.QTI_ZIP, qti_ids)

        self._republish_unchanged(node)

        self.assertFalse(node.files.filter(preset_id=format_presets.QTI_ZIP).exists())
        item_stems, exercise_data = _read_perseus_archive(node)
        self.assertEqual(item_stems, set(hex_ids))
        self.assertEqual(exercise_data["all_assessment_items"], hex_ids)
        self.assertEqual(self._published_item_ids(title), hex_ids)

    def test_unchanged_republish_rebuilds_unanswerable_numeric_inputs(self):
        node = cc.ContentNode.objects.get(title="Perseus + Readable Inputs Exercise")
        item_ids = self._assessment_ids(node)
        for case, value in (("no answers", ""), ("overflowing", '{"value": inf}')):
            with self.subTest(case=case):
                input_json = (
                    '{"question": {"widgets": {"numeric-input 1": {"type": '
                    '"numeric-input", "options": {"answers": [%s]}}}}}' % value
                )
                self._store_archive(
                    node, format_presets.EXERCISE, item_ids, item_json=input_json
                )

                self._republish_unchanged(node)

                self.assertCountEqual(
                    [answers for _, answers in self._numeric_input_answers(node)],
                    [values for _, values in READABLE_PERSEUS_INPUT_ANSWERS],
                )

    def test_unchanged_republish_keeps_perseus_archive_with_answered_inputs(self):
        node = cc.ContentNode.objects.get(title="Perseus + Readable Inputs Exercise")
        file_ids = set(node.files.values_list("id", flat=True))

        self._republish_unchanged(node)

        self.assertEqual(set(node.files.values_list("id", flat=True)), file_ids)

    def test_unchanged_republish_repairs_archives_after_a_failed_publish(self):
        title = "Native QTI + Non Hex Input Exercise"
        node = cc.ContentNode.objects.get(title=title)
        node.files.filter(preset_id=format_presets.QTI_ZIP).delete()
        self._store_archive(node, format_presets.EXERCISE, ["stale"])

        cc.ContentNode.objects.update(changed=False)

        with patch(
            "contentcuration.utils.publish.PerseusExerciseGenerator"
            ".create_exercise_archive",
            side_effect=OSError,
        ), self.assertRaises(OSError):
            create_content_database(
                self.content_channel, True, self.admin_user.id, False
            )
        self._republish_unchanged(node)

        self._assert_archive_ids_match_assessment_metadata(title, 1)

    def test_unchanged_republish_rebuilds_archive_holding_skipped_native_items(self):
        title = "Native QTI Unreadable Floats Exercise"
        node = cc.ContentNode.objects.get(title=title)
        stored_ids = [
            parse_qti_xml(item.raw_data).getroot().get("identifier")
            for item in node.assessment_items.order_by("order")
        ]
        self._store_archive(node, format_presets.QTI_ZIP, stored_ids)

        self._republish_unchanged(node)

        self._assert_archive_ids_match_assessment_metadata(title, 1)


class IdentifierClashPublishTestCase(ExportChannelTestBase):
    def setUp(self):
        super(IdentifierClashPublishTestCase, self).setUp()
        self.content_channel = channel()
        exercise_extra_fields = {
            "options": {
                "completion_criteria": {
                    "model": "mastery",
                    "threshold": {
                        "m": 1,
                        "n": 2,
                        "mastery_model": exercises.M_OF_N,
                    },
                }
            }
        }
        self._create_identifier_clash_nodes(
            exercise_extra_fields, self.content_channel.main_tree
        )

        non_hex_exercise = create_node(
            {
                "kind_id": "exercise",
                "title": "Non Hex Perseus Exercise",
                "extra_fields": exercise_extra_fields,
            }
        )
        non_hex_exercise.complete = True
        non_hex_exercise.parent = self.content_channel.main_tree
        non_hex_exercise.save()
        cc.AssessmentItem.objects.create(
            contentnode=non_hex_exercise,
            assessment_id="perseus-question-test",
            type=exercises.PERSEUS_QUESTION,
            question="",
            answers="[]",
            hints="[]",
            raw_data="{}",
            order=1,
            randomize=False,
        )
        self._create_perseus_only_unit()

        set_channel_icon_encoding(self.content_channel)
        with self.assertLogs(level="WARNING") as logs:
            self.tempdb = create_content_database(
                self.content_channel, True, self.admin_user.id, True
            )
        self.publish_log = "\n".join(logs.output)
        set_active_content_database(self.tempdb)

    def _create_identifier_clash_nodes(self, exercise_extra_fields, exercise_parent):
        exercise = create_node(
            {
                "kind_id": "exercise",
                "title": "Native QTI Identifier Clash Exercise",
                "extra_fields": exercise_extra_fields,
            }
        )
        exercise.complete = True
        exercise.parent = exercise_parent
        exercise.save()
        self.skipped_exercise_ids = [
            self._create_assessment_item(exercise, exercises.QTI, raw_data, order)
            for order, raw_data in enumerate(
                [VALID_CHOICE_ITEM, VALID_CHOICE_ITEM, NO_IDENTIFIER_CHOICE_ITEM]
            )
        ]
        self._create_assessment_item(exercise, exercises.QTI, ITEM_2_CHOICE_ITEM, 3)

        unit = create_node(
            {
                "kind_id": "topic",
                "title": "Identifier Clash Unit",
                "children": [
                    {"kind_id": "video", "title": "Clash Unit Video", "children": []}
                ],
            },
            parent=self.content_channel.main_tree,
        )
        ids = {}
        for order, (key, item_type, raw_data) in enumerate(
            [
                ("A", exercises.SINGLE_SELECTION, "{}"),
                ("B", exercises.SINGLE_SELECTION, "{}"),
                ("C1", exercises.QTI, VALID_CHOICE_ITEM),
                ("C2", exercises.QTI, VALID_CHOICE_ITEM),
                ("D", exercises.QTI, NO_IDENTIFIER_CHOICE_ITEM),
                ("E", exercises.QTI, ITEM_2_CHOICE_ITEM),
                ("F", exercises.QTI, INVALID_ITEM_2_CHOICE_ITEM),
            ]
        ):
            ids[key] = self._create_assessment_item(unit, item_type, raw_data, order)
        self.clash_unit_ids = ids
        unit.extra_fields = {
            "options": {
                "modality": modalities.UNIT,
                "completion_criteria": {
                    "model": "mastery",
                    "threshold": {
                        "mastery_model": exercises.PRE_POST_TEST,
                        "pre_post_test": {
                            "assessment_item_ids": list(ids.values()),
                            "version_a_item_ids": [
                                ids[key] for key in ("A", "C1", "D", "E")
                            ],
                            "version_b_item_ids": [
                                ids[key] for key in ("B", "C2", "F")
                            ],
                        },
                    },
                },
                "assessment_objectives": {
                    assessment_id: [f"objective {key}"]
                    for key, assessment_id in ids.items()
                },
            }
        }
        unit.complete = True
        unit.save()

    def _create_perseus_only_unit(self):
        unit = create_node(
            {
                "kind_id": "topic",
                "title": "Perseus Only Unit",
                "children": [
                    {"kind_id": "video", "title": "Perseus Unit Video", "children": []}
                ],
            },
            parent=self.content_channel.main_tree,
        )
        ids = [
            self._create_assessment_item(unit, exercises.PERSEUS_QUESTION, "{}", order)
            for order in range(2)
        ]
        self.perseus_unit_options = {
            "modality": modalities.UNIT,
            "completion_criteria": {
                "model": "mastery",
                "threshold": {
                    "mastery_model": exercises.PRE_POST_TEST,
                    "pre_post_test": {
                        "assessment_item_ids": ids,
                        "version_a_item_ids": [ids[0]],
                        "version_b_item_ids": [ids[1]],
                    },
                },
            },
            "assessment_objectives": {
                assessment_id: ["objective"] for assessment_id in ids
            },
        }
        unit.extra_fields = {"options": deepcopy(self.perseus_unit_options)}
        unit.complete = True
        unit.save()

    def test_items_with_clashing_or_missing_identifiers_are_left_out(self):
        title = "Native QTI Identifier Clash Exercise"
        node = cc.ContentNode.objects.get(title=title)
        self.assertEqual(self._read_qti_manifest_ids(node), ["item_2"])
        item_stems, exercise_data = _read_perseus_archive(node)
        self.assertEqual(item_stems, {"item_2"})
        self.assertEqual(exercise_data["all_assessment_items"], ["item_2"])
        published_node = kolibri_models.ContentNode.objects.get(title=title)
        self.assertEqual(
            published_node.assessmentmetadata.get().assessment_item_ids, ["item_2"]
        )
        for assessment_id in self.skipped_exercise_ids:
            self.assertIn(assessment_id, self.publish_log)

    def _published_clash_unit_options(self):
        return kolibri_models.ContentNode.objects.get(
            title="Identifier Clash Unit"
        ).options

    def _assert_clash_unit_options_pruned(self):
        first, second = (hex_to_qti_id(self.clash_unit_ids[key]) for key in ("A", "B"))
        options = self._published_clash_unit_options()
        pre_post_test = options["completion_criteria"]["threshold"]["pre_post_test"]
        self.assertEqual(
            pre_post_test["assessment_item_ids"], [first, second, "item_2"]
        )
        self.assertEqual(pre_post_test["version_a_item_ids"], [first, "item_2"])
        self.assertEqual(pre_post_test["version_b_item_ids"], [second])
        self.assertEqual(
            options["assessment_objectives"],
            {
                first: ["objective A"],
                second: ["objective B"],
                "item_2": ["objective E"],
            },
        )

    def test_unit_options_name_only_packaged_items(self):
        self._assert_clash_unit_options_pruned()

    def test_perseus_only_unit_options_publish_unpruned(self):
        options = kolibri_models.ContentNode.objects.get(
            title="Perseus Only Unit"
        ).options
        for key, value in self.perseus_unit_options.items():
            self.assertEqual(options[key], value)

    def test_unit_pruned_below_pre_post_test_minimum_logs_error(self):
        message = "pre/post test is invalid after pruning"
        self.assertNotIn(message, self.publish_log)

        unit = cc.ContentNode.objects.get(title="Identifier Clash Unit")
        unit.extra_fields["options"]["completion_criteria"]["threshold"][
            "pre_post_test"
        ]["version_b_item_ids"] = [self.clash_unit_ids[key] for key in ("C2", "F")]
        unit.save()
        with self.assertLogs(level="ERROR") as logs:
            self._republish(force_exercises=True)

        self.assertIn(f"UNIT {unit.pk} {message}", "\n".join(logs.output))
        pre_post_test = self._published_clash_unit_options()["completion_criteria"][
            "threshold"
        ]["pre_post_test"]
        self.assertEqual(pre_post_test["version_b_item_ids"], [])

    def test_unit_prune_drops_answerless_input_with_non_hex_id(self):
        unit = cc.ContentNode.objects.get(title="Identifier Clash Unit")
        cc.AssessmentItem.objects.create(
            contentnode=unit,
            assessment_id="not-hex-input",
            type=exercises.INPUT_QUESTION,
            question="What is 2+2?",
            answers="[]",
            hints="[]",
            raw_data="{}",
            order=7,
            randomize=False,
        )
        unit.extra_fields["options"]["completion_criteria"]["threshold"][
            "pre_post_test"
        ]["assessment_item_ids"].append("not-hex-input")
        unit.save()

        self._republish(force_exercises=True)

        self._assert_clash_unit_options_pruned()

    def test_unchanged_unit_republish_names_only_packaged_items(self):
        unit = cc.ContentNode.objects.get(title="Identifier Clash Unit")
        qti_file_pk = unit.files.get(preset_id=format_presets.QTI_ZIP).pk
        unit.changed = False
        unit.save()

        self._republish(force_exercises=False)

        self.assertEqual(
            unit.files.get(preset_id=format_presets.QTI_ZIP).pk, qti_file_pk
        )
        self._assert_clash_unit_options_pruned()

    def test_perseus_only_exercise_with_non_hex_item_id_publishes(self):
        node = cc.ContentNode.objects.get(title="Non Hex Perseus Exercise")
        item_stems, exercise_data = _read_perseus_archive(node)
        self.assertEqual(item_stems, {"perseus-question-test"})
        self.assertEqual(
            exercise_data["all_assessment_items"], ["perseus-question-test"]
        )


class EmptyChannelTestCase(StudioTestCase):
    @classmethod
    def setUpClass(cls):
        super(EmptyChannelTestCase, cls).setUpClass()
        cls.patch_copy_db = patch("contentcuration.utils.publish.save_export_database")
        cls.patch_copy_db.start()

    @classmethod
    def tearDownClass(cls):
        super(EmptyChannelTestCase, cls).tearDownClass()
        cls.patch_copy_db.stop()

    def test_publish_empty_channel(self):
        content_channel = channel()
        set_channel_icon_encoding(content_channel)
        content_channel.main_tree.complete = True
        content_channel.main_tree.save()
        content_channel.main_tree.get_descendants().exclude(kind_id="topic").delete()
        with self.assertRaises(ChannelIncompleteError):
            create_content_database(content_channel, True, self.admin_user.id, True)


class ChannelExportUtilityFunctionTestCase(StudioTestCase):
    @classmethod
    def setUpClass(cls):
        super(ChannelExportUtilityFunctionTestCase, cls).setUpClass()
        cls.patch_copy_db = patch("contentcuration.utils.publish.save_export_database")
        cls.patch_copy_db.start()

    @classmethod
    def tearDownClass(cls):
        super(ChannelExportUtilityFunctionTestCase, cls).tearDownClass()
        cls.patch_copy_db.stop()

    def setUp(self):
        super(ChannelExportUtilityFunctionTestCase, self).setUp()
        fh, output_db = tempfile.mkstemp(suffix=".sqlite3")
        self.output_db = output_db
        set_active_content_database(self.output_db)
        call_command(
            "migrate", "content", database=get_active_content_database(), no_input=True
        )

    def tearDown(self):
        # Clean up datbase connection after the test
        connections[self.output_db].close()
        del connections.databases[self.output_db]
        super(ChannelExportUtilityFunctionTestCase, self).tearDown()
        set_active_content_database(None)
        if os.path.exists(self.output_db):
            os.remove(self.output_db)
        clear_tasks()

    def test_convert_channel_thumbnail_empty_thumbnail(self):
        channel = cc.Channel.objects.create(actor_id=self.admin_user.id)
        self.assertEqual("", convert_channel_thumbnail(channel))

    def test_convert_channel_thumbnail_static_thumbnail(self):
        channel = cc.Channel.objects.create(
            thumbnail="/static/kolibri_flapping_bird.png", actor_id=self.admin_user.id
        )
        self.assertEqual("", convert_channel_thumbnail(channel))

    def test_convert_channel_thumbnail_encoding_valid(self):
        channel = cc.Channel.objects.create(
            thumbnail="/content/kolibri_flapping_bird.png",
            thumbnail_encoding={"base64": "flappy_bird"},
            actor_id=self.admin_user.id,
        )
        self.assertEqual("flappy_bird", convert_channel_thumbnail(channel))

    def test_convert_channel_thumbnail_encoding_invalid(self):
        with patch(
            "contentcuration.utils.publish.get_thumbnail_encoding",
            return_value="this is a test",
        ):
            channel = cc.Channel.objects.create(
                thumbnail="/content/kolibri_flapping_bird.png",
                thumbnail_encoding={},
                actor_id=self.admin_user.id,
            )
            self.assertEqual("this is a test", convert_channel_thumbnail(channel))

    def test_create_slideshow_manifest(self):
        ccnode = cc.ContentNode.objects.create(
            kind_id=slideshow(), extra_fields={}, complete=True
        )
        create_slideshow_manifest(ccnode)
        manifest_collection = cc.File.objects.filter(
            contentnode=ccnode, preset_id="slideshow_manifest"
        )
        assert len(manifest_collection) == 1


class ChannelExportPrerequisiteTestCase(StudioTestCase):
    @classmethod
    def setUpClass(cls):
        super(ChannelExportPrerequisiteTestCase, cls).setUpClass()
        cls.patch_copy_db = patch("contentcuration.utils.publish.save_export_database")
        cls.patch_copy_db.start()

    def setUp(self):
        super(ChannelExportPrerequisiteTestCase, self).setUp()
        fh, output_db = tempfile.mkstemp(suffix=".sqlite3")
        self.output_db = output_db
        set_active_content_database(self.output_db)
        call_command(
            "migrate", "content", database=get_active_content_database(), no_input=True
        )

    def tearDown(self):
        # Clean up datbase connection after the test
        connections[self.output_db].close()
        del connections.databases[self.output_db]
        super(ChannelExportPrerequisiteTestCase, self).tearDown()
        set_active_content_database(None)
        if os.path.exists(self.output_db):
            os.remove(self.output_db)

    def test_nonexistent_prerequisites(self):
        channel = cc.Channel.objects.create(actor_id=self.admin_user.id)
        node1 = cc.ContentNode.objects.create(
            kind_id="exercise", parent_id=channel.main_tree.pk, complete=True
        )
        exercise = cc.ContentNode.objects.create(kind_id="exercise", complete=True)

        cc.PrerequisiteContentRelationship.objects.create(
            target_node=exercise, prerequisite=node1
        )
        map_prerequisites(node1)


class ChannelExportPublishedData(StudioTestCase):
    def setUp(self):
        super().setUpBase()

        self.license1 = cc.License.objects.create(
            id=100,
            license_name="License 1",
            license_description="Description 1",
            license_url="http://example.com/license1",
        )
        self.license2 = cc.License.objects.create(
            id=101,
            license_name="License 2",
            license_description="Description 2",
            license_url="http://example.com/license2",
        )

        self.category1 = "Category 1"
        self.category2 = "Category 2"

        self.node1 = self.channel.main_tree.get_root()
        self.node2 = self.channel.main_tree.get_children().first()
        self.node3 = self.node2.get_children().first()
        self.node4 = self.node3.get_next_sibling()

        self.node1.license = self.license1
        self.node1.categories = {self.category1: True}
        self.node1.published = True
        self.node1.save()

        self.node2.license = self.license2
        self.node2.categories = {self.category2: True}
        self.node2.published = True
        self.node2.save()

        self.node3.license = self.license1
        self.node3.categories = {self.category1: True}
        self.node3.published = True
        self.node3.save()

        self.node4.license = None
        self.node4.categories = None
        self.node4.published = True
        self.node4.save()

    def test_fill_published_fields__version_notes(self):
        version_notes = description()
        self.channel.last_published
        fill_published_fields(self.channel, version_notes)
        self.assertTrue(self.channel.published_data)
        self.assertIsNotNone(self.channel.published_data.get(0))
        self.assertEqual(self.channel.published_data[0]["version_notes"], version_notes)

    def test_fill_published_fields__included_licenses(self):
        version_notes = description()
        fill_published_fields(self.channel, version_notes)

        returned_license_ids = self.channel.published_data[0]["included_licenses"]
        expected_license_ids = [self.license1.id, self.license2.id]

        self.assertEqual(len(returned_license_ids), len(expected_license_ids))
        self.assertSetEqual(set(returned_license_ids), set(expected_license_ids))

    def test_fill_published_fields__included_categories(self):
        version_notes = description()
        fill_published_fields(self.channel, version_notes)

        expected_categories = [self.category1, self.category2]
        returned_categories = self.channel.published_data[0]["included_categories"]

        self.assertEqual(len(returned_categories), len(expected_categories))
        self.assertSetEqual(set(returned_categories), set(expected_categories))


class PublishFailCleansUpTaskObjects(StudioTestCase):
    def setUp(self):
        super(PublishFailCleansUpTaskObjects, self).setUpBase()

    def test_failed_task_objects_cleaned_up_when_publishing(self):
        channel_id = self.channel.id
        task_name = "export-channel"
        task_id = uuid.uuid4().hex
        pk = "ab684452f2ad4ba6a1426d6410139f60"
        table = "channel"
        task_kwargs = json.dumps({"pk": pk, "table": table})
        signature = generate_task_signature(
            task_name, task_kwargs=task_kwargs, channel_id=channel_id
        )

        TaskResult.objects.create(
            task_id=task_id,
            status=states.FAILURE,
            task_name=task_name,
        )

        CustomTaskMetadata.objects.create(
            task_id=task_id, channel_id=channel_id, user=self.user, signature=signature
        )

        assert TaskResult.objects.filter(task_id=task_id).exists()
        assert CustomTaskMetadata.objects.filter(task_id=task_id).exists()

        with create_change_tracker(pk, table, channel_id, self.user, task_name):
            assert not TaskResult.objects.filter(task_id=task_id).exists()
            assert not CustomTaskMetadata.objects.filter(task_id=task_id).exists()
            new_task_result = TaskResult.objects.filter(
                task_name=task_name, status=states.STARTED
            ).first()
            new_custom_task_metadata = CustomTaskMetadata.objects.get(
                channel_id=channel_id, user=self.user, signature=signature
            )
            assert new_custom_task_metadata.task_id == new_task_result.task_id


class PublishStagingTreeTestCase(StudioTestCase):
    @classmethod
    def setUpClass(cls):
        super(PublishStagingTreeTestCase, cls).setUpClass()
        cls.patch_copy_db = patch("contentcuration.utils.publish.save_export_database")
        cls.mock_save_export = cls.patch_copy_db.start()

    @classmethod
    def tearDownClass(cls):
        super(PublishStagingTreeTestCase, cls).tearDownClass()
        cls.patch_copy_db.stop()

    def setUp(self):
        super(PublishStagingTreeTestCase, self).setUp()

        self.channel_version = 3
        self.incomplete_video_in_staging = "Incomplete video in staging tree"
        self.complete_video_in_staging = "Complete video in staging tree"
        self.incomplete_video_in_main = "Incomplete video in main tree"
        self.complete_video_in_main = "Complete video in main tree"

        self.content_channel = channel()
        self.content_channel.staging_tree = tree()
        self.content_channel.version = self.channel_version
        self.content_channel.save()

        # Incomplete node should be excluded.
        new_node = create_node(
            {
                "kind_id": "video",
                "title": self.incomplete_video_in_staging,
                "children": [],
            }
        )
        new_node.complete = False
        new_node.parent = self.content_channel.staging_tree
        new_node.published = False
        new_node.save()

        # Complete node should be included.
        new_video = create_node(
            {
                "kind_id": "video",
                "title": self.complete_video_in_staging,
                "children": [],
            }
        )
        new_video.complete = True
        new_video.parent = self.content_channel.staging_tree
        new_node.published = False
        new_video.save()

        # Incomplete node in main_tree.
        new_node = create_node(
            {"kind_id": "video", "title": self.incomplete_video_in_main, "children": []}
        )
        new_node.complete = False
        new_node.parent = self.content_channel.main_tree
        new_node.published = False
        new_node.save()

        # Complete node in main_tree.
        new_node = create_node(
            {"kind_id": "video", "title": self.complete_video_in_main, "children": []}
        )
        new_node.complete = True
        new_node.parent = self.content_channel.main_tree
        new_node.published = False
        new_node.save()

    def run_publish_channel(self):
        publish_channel(
            self.admin_user.id,
            self.content_channel.id,
            force=False,
            force_exercises=False,
            send_email=False,
            progress_tracker=None,
            is_draft_version=True,
            use_staging_tree=True,
        )

    def test_none_staging_tree(self):
        self.content_channel.staging_tree = None
        self.content_channel.save()
        with self.assertRaises(NoneContentNodeTreeError):
            self.run_publish_channel()

    def test_staging_tree_not_published_for_draft(self):
        self.run_publish_channel()
        self.assertFalse(self.content_channel.staging_tree.published)

    def test_next_version_exported(self):
        self.run_publish_channel()
        self.mock_save_export.assert_called_with(
            self.content_channel.id,
            "next",
            True,
        )

    def test_main_tree_not_impacted(self):
        self.assertFalse(self.content_channel.main_tree.published)
        self.run_publish_channel()
        self.content_channel.refresh_from_db()
        self.assertFalse(self.content_channel.main_tree.published)

    def test_channel_version_not_incremented(self):
        self.assertEqual(self.content_channel.version, self.channel_version)
        self.run_publish_channel()
        self.content_channel.refresh_from_db()
        self.assertEqual(self.content_channel.version, self.channel_version)

    def test_staging_tree_used_for_publish(self):
        set_channel_icon_encoding(self.content_channel)
        self.tempdb = create_content_database(
            self.content_channel,
            True,
            self.admin_user.id,
            True,
            progress_tracker=None,
            is_draft_version=True,
            use_staging_tree=True,
        )
        set_active_content_database(self.tempdb)

        nodes = kolibri_models.ContentNode.objects.all()
        self.assertEqual(
            nodes.filter(title=self.incomplete_video_in_staging).count(), 0
        )
        self.assertEqual(nodes.filter(title=self.complete_video_in_staging).count(), 1)
        self.assertEqual(nodes.filter(title=self.incomplete_video_in_main).count(), 0)
        self.assertEqual(nodes.filter(title=self.complete_video_in_main).count(), 0)

        cleanup_content_database_connection(self.tempdb)
        set_active_content_database(None)
        if os.path.exists(self.tempdb):
            os.remove(self.tempdb)


class PublishDraftUsingMainTreeTestCase(StudioTestCase):
    @classmethod
    def setUpClass(cls):
        super(PublishDraftUsingMainTreeTestCase, cls).setUpClass()
        cls.patch_copy_db = patch("contentcuration.utils.publish.save_export_database")
        cls.mock_save_export = cls.patch_copy_db.start()

    @classmethod
    def tearDownClass(cls):
        super(PublishDraftUsingMainTreeTestCase, cls).tearDownClass()
        cls.patch_copy_db.stop()

    def setUp(self):
        super(PublishDraftUsingMainTreeTestCase, self).setUp()

        self.channel_version = 3
        self.incomplete_video_in_main = "Incomplete video in main tree"
        self.complete_video_in_main = "Complete video in main tree"

        self.content_channel = channel()
        self.content_channel.version = self.channel_version
        self.content_channel.save()

        # Incomplete node in main_tree should be excluded.
        new_node = create_node(
            {"kind_id": "video", "title": self.incomplete_video_in_main, "children": []}
        )
        new_node.complete = False
        new_node.parent = self.content_channel.main_tree
        new_node.published = False
        new_node.save()

        # Complete node in main_tree should be included.
        new_node = create_node(
            {"kind_id": "video", "title": self.complete_video_in_main, "children": []}
        )
        new_node.complete = True
        new_node.parent = self.content_channel.main_tree
        new_node.published = False
        new_node.save()

    def run_publish_channel(self):
        publish_channel(
            self.admin_user.id,
            self.content_channel.id,
            force=False,
            force_exercises=False,
            send_email=False,
            progress_tracker=None,
            is_draft_version=True,
            use_staging_tree=False,
        )

    def test_next_version_exported(self):
        self.run_publish_channel()
        self.mock_save_export.assert_called_with(
            self.content_channel.id,
            "next",
            True,
        )

    def test_main_tree_not_impacted(self):
        self.assertFalse(self.content_channel.main_tree.published)
        self.run_publish_channel()
        self.content_channel.refresh_from_db()
        self.assertFalse(self.content_channel.main_tree.published)

    def test_channel_version_not_incremented(self):
        self.assertEqual(self.content_channel.version, self.channel_version)
        self.run_publish_channel()
        self.content_channel.refresh_from_db()
        self.assertEqual(self.content_channel.version, self.channel_version)

    def test_main_tree_used_for_publish(self):
        set_channel_icon_encoding(self.content_channel)
        self.tempdb = create_content_database(
            self.content_channel,
            True,
            self.admin_user.id,
            True,
            progress_tracker=None,
            is_draft_version=True,
            use_staging_tree=False,
        )
        set_active_content_database(self.tempdb)

        nodes = kolibri_models.ContentNode.objects.all()
        self.assertEqual(nodes.filter(title=self.incomplete_video_in_main).count(), 0)
        self.assertEqual(nodes.filter(title=self.complete_video_in_main).count(), 1)

        cleanup_content_database_connection(self.tempdb)
        set_active_content_database(None)
        if os.path.exists(self.tempdb):
            os.remove(self.tempdb)

    def test_only_next_file_created(self):
        self.mock_save_export.reset_mock()
        self.run_publish_channel()
        self.assertEqual(self.mock_save_export.call_count, 1)
        call_args = self.mock_save_export.call_args
        self.assertEqual(call_args[0][1], "next")
        self.assertEqual(call_args[0][2], True)


class PublishChannelDraftCleanupTestCase(StudioTestCase):
    """Test that publish cleans up draft artifacts."""

    @classmethod
    def setUpClass(cls):
        super(PublishChannelDraftCleanupTestCase, cls).setUpClass()
        cls.patch_copy_db = patch("contentcuration.utils.publish.save_export_database")
        cls.patch_copy_db.start()

    @classmethod
    def tearDownClass(cls):
        super(PublishChannelDraftCleanupTestCase, cls).tearDownClass()
        cls.patch_copy_db.stop()

    def setUp(self):
        super(PublishChannelDraftCleanupTestCase, self).setUp()

        self._temp_directory_ctx = tempfile.TemporaryDirectory()
        self.test_db_root_dir = self._temp_directory_ctx.__enter__()

        restricted_storage = RestrictedFileSystemStorage(location=self.test_db_root_dir)

        self._storage_patch_ctx = mock.patch(
            "contentcuration.utils.publish.storage",
            new=restricted_storage,
        )
        self._storage_patch_ctx.__enter__()

        os.makedirs(
            os.path.join(self.test_db_root_dir, settings.DB_ROOT), exist_ok=True
        )

        self.content_channel = channel()
        self.content_channel.version = 2
        self.content_channel.save()

        self.draft_db_path = os.path.join(
            self.test_db_root_dir,
            settings.DB_ROOT,
            f"{self.content_channel.id}-next.sqlite3",
        )

    def tearDown(self):
        self._temp_directory_ctx.__exit__(None, None, None)
        self._storage_patch_ctx.__exit__(None, None, None)

        super(PublishChannelDraftCleanupTestCase, self).tearDown()

    def run_publish(self):
        publish_channel(
            self.admin_user.id,
            self.content_channel.id,
            force=True,
            force_exercises=False,
            send_email=False,
            progress_tracker=None,
            is_draft_version=False,
            use_staging_tree=False,
        )

    def test_draft_channel_version_removed(self):
        create_draft_channel_version(self.content_channel)
        self.assertTrue(
            cc.ChannelVersion.objects.filter(
                channel=self.content_channel, version=None
            ).exists()
        )

        self.run_publish()

        self.assertFalse(
            cc.ChannelVersion.objects.filter(
                channel=self.content_channel, version=None
            ).exists()
        )

    def test_draft_database_removed(self):
        with open(self.draft_db_path, "w") as f:
            f.write("draft content")
        self.assertTrue(os.path.exists(self.draft_db_path))

        self.run_publish()

        self.assertFalse(os.path.exists(self.draft_db_path))

    def test_no_draft_artifacts_no_error(self):
        self.assertFalse(
            cc.ChannelVersion.objects.filter(
                channel=self.content_channel, version=None
            ).exists()
        )
        self.assertFalse(os.path.exists(self.draft_db_path))

        self.run_publish()

    def test_published_channel_versions_not_affected(self):
        create_draft_channel_version(self.content_channel)

        published_count = cc.ChannelVersion.objects.filter(
            channel=self.content_channel, version__isnull=False
        ).count()

        self.run_publish()

        self.content_channel.refresh_from_db()
        new_published_count = cc.ChannelVersion.objects.filter(
            channel=self.content_channel, version__isnull=False
        ).count()

        self.assertEqual(new_published_count, published_count + 1)
        self.assertFalse(
            cc.ChannelVersion.objects.filter(
                channel=self.content_channel, version=None
            ).exists()
        )
