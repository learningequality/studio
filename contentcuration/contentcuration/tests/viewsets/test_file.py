import hashlib
import uuid
from unittest import mock
from urllib.parse import urlsplit

import requests
from django.conf import settings
from django.core.files.storage import default_storage
from django.test import override_settings
from django.urls import reverse
from le_utils.constants import content_kinds
from le_utils.constants import file_formats
from le_utils.constants import format_presets

from contentcuration import models
from contentcuration.tests import testdata
from contentcuration.tests.base import StudioAPITestCase
from contentcuration.tests.viewsets.base import generate_create_event
from contentcuration.tests.viewsets.base import generate_delete_event
from contentcuration.tests.viewsets.base import generate_update_event
from contentcuration.tests.viewsets.base import SyncTestMixin
from contentcuration.viewsets.file import FileUploadURLSerializer
from contentcuration.viewsets.file import MAX_NON_RESUMABLE_UPLOAD_SIZE
from contentcuration.viewsets.sync.constants import CONTENTNODE
from contentcuration.viewsets.sync.constants import FILE


class SyncTestCase(SyncTestMixin, StudioAPITestCase):
    @property
    def file_metadata(self):
        return {
            "id": uuid.uuid4().hex,
            "contentnode": self.channel.main_tree.get_descendants().first().id,
            "checksum": uuid.uuid4().hex,
            "preset": format_presets.AUDIO,
            "file_format": file_formats.MP3,
            "uploaded_by": self.user.id,
        }

    @property
    def file_db_metadata(self):
        return {
            "id": uuid.uuid4().hex,
            "contentnode_id": self.channel.main_tree.get_descendants().first().id,
            "checksum": uuid.uuid4().hex,
            "preset_id": format_presets.AUDIO,
            "file_format_id": file_formats.MP3,
            "uploaded_by": self.user,
        }

    def setUp(self):
        super(SyncTestCase, self).setUp()
        self.channel = testdata.channel()
        self.user = testdata.user()
        self.channel.editors.add(self.user)
        self.client.force_authenticate(user=self.user)

    def test_cannot_create_file(self):
        file = self.file_metadata
        response = self.sync_changes(
            [generate_create_event(file["id"], FILE, file, channel_id=self.channel.id)],
        )
        self.assertEqual(len(response.data["errors"]), 1)
        try:
            models.File.objects.get(id=file["id"])
            self.fail("File was created")
        except models.File.DoesNotExist:
            pass

    def test_cannot_create_files(self):
        file1 = self.file_metadata
        file2 = self.file_metadata
        response = self.sync_changes(
            [
                generate_create_event(
                    file1["id"], FILE, file1, channel_id=self.channel.id
                ),
                generate_create_event(
                    file2["id"], FILE, file2, channel_id=self.channel.id
                ),
            ],
        )
        self.assertEqual(len(response.data["errors"]), 2)
        try:
            models.File.objects.get(id=file1["id"])
            self.fail("File 1 was created")
        except models.File.DoesNotExist:
            pass

        try:
            models.File.objects.get(id=file2["id"])
            self.fail("File 2 was created")
        except models.File.DoesNotExist:
            pass

    def test_update_file(self):

        file = models.File.objects.create(**self.file_db_metadata)
        new_preset = format_presets.VIDEO_HIGH_RES

        response = self.sync_changes(
            [
                generate_update_event(
                    file.id, FILE, {"preset": new_preset}, channel_id=self.channel.id
                )
            ],
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(
            models.File.objects.get(id=file.id).preset_id,
            new_preset,
        )

    def test_update_file_no_channel(self):
        file_metadata = self.file_db_metadata
        contentnode_id = file_metadata.pop("contentnode_id")
        file = models.File.objects.create(**file_metadata)

        response = self.sync_changes(
            [
                generate_update_event(
                    file.id,
                    FILE,
                    {"contentnode": contentnode_id},
                    channel_id=self.channel.id,
                )
            ],
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(
            models.File.objects.get(id=file.id).contentnode_id,
            contentnode_id,
        )

    def test_update_file_with_complete_contentnode(self):
        file_data = self.file_db_metadata
        del file_data["contentnode_id"]
        file = models.File.objects.create(**file_data)

        complete_except_no_file = models.ContentNode(
            title="yes",
            kind_id=file.preset,
            parent=self.channel.main_tree,
            license_id=models.License.objects.first().id,
            license_description="don't do this!",
            copyright_holder="Some person",
        )
        errors = complete_except_no_file.mark_complete()
        complete_except_no_file.save()

        self.assertTrue(len(errors) > 0)

        self.assertEqual(complete_except_no_file.complete, False)

        self.sync_changes(
            [
                generate_update_event(
                    file.id,
                    FILE,
                    {"contentnode": complete_except_no_file.id},
                    channel_id=self.channel.id,
                )
            ],
        )

        # We should see two Changes, one of them should be for the CONTENTNODE table
        self.assertEqual(models.Change.objects.count(), 2)
        self.assertEqual(models.Change.objects.filter(table=CONTENTNODE).count(), 1)

        complete_except_no_file.refresh_from_db()

        self.assertTrue(complete_except_no_file.complete)

    def test_update_file_no_channel_permission(self):
        file = models.File.objects.create(**self.file_db_metadata)
        new_preset = format_presets.VIDEO_HIGH_RES

        self.channel.editors.remove(self.user)

        response = self.sync_changes(
            [
                generate_update_event(
                    file.id, FILE, {"preset": new_preset}, channel_id=self.channel.id
                )
            ],
        )
        self.assertEqual(len(response.data["disallowed"]), 1)
        self.assertNotEqual(
            models.File.objects.get(id=file.id).preset_id,
            new_preset,
        )

    def test_update_file_no_channel_edit_permission(self):
        file = models.File.objects.create(**self.file_db_metadata)
        new_preset = format_presets.VIDEO_HIGH_RES

        self.channel.editors.remove(self.user)
        self.channel.viewers.add(self.user)

        response = self.sync_changes(
            [
                generate_update_event(
                    file.id, FILE, {"preset": new_preset}, channel_id=self.channel.id
                )
            ],
        )
        self.assertEqual(len(response.data["disallowed"]), 1)
        self.assertNotEqual(
            models.File.objects.get(id=file.id).preset_id,
            new_preset,
        )

    def test_update_file_no_node_permission(self):
        file = models.File.objects.create(**self.file_db_metadata)
        new_channel = testdata.channel()
        new_channel_node = new_channel.main_tree.get_descendants().first().id

        self.sync_changes(
            [
                generate_update_event(
                    file.id,
                    FILE,
                    {"contentnode": new_channel_node},
                    channel_id=self.channel.id,
                )
            ],
        )
        self.assertNotEqual(
            models.File.objects.get(id=file.id).contentnode,
            new_channel_node,
        )

    def test_update_file_no_assessmentitem_permission(self):
        file = models.File.objects.create(**self.file_db_metadata)
        new_channel = testdata.channel()
        new_channel_exercise = (
            new_channel.main_tree.get_descendants()
            .filter(kind_id=content_kinds.EXERCISE)
            .first()
        )
        new_channel_assessmentitem = new_channel_exercise.assessment_items.first().id

        self.sync_changes(
            [
                generate_update_event(
                    file.id,
                    FILE,
                    {"assessment_item": new_channel_assessmentitem},
                    channel_id=self.channel.id,
                )
            ],
        )
        self.assertNotEqual(
            models.File.objects.get(id=file.id).assessment_item,
            new_channel_assessmentitem,
        )

    def test_update_files(self):

        file1 = models.File.objects.create(**self.file_db_metadata)
        file2 = models.File.objects.create(**self.file_db_metadata)
        new_preset = format_presets.VIDEO_HIGH_RES

        response = self.sync_changes(
            [
                generate_update_event(
                    file1.id, FILE, {"preset": new_preset}, channel_id=self.channel.id
                ),
                generate_update_event(
                    file2.id, FILE, {"preset": new_preset}, channel_id=self.channel.id
                ),
            ],
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(
            models.File.objects.get(id=file1.id).preset_id,
            new_preset,
        )
        self.assertEqual(
            models.File.objects.get(id=file2.id).preset_id,
            new_preset,
        )

    def test_update_file_empty(self):

        file = models.File.objects.create(**self.file_db_metadata)
        response = self.sync_changes(
            [generate_update_event(file.id, FILE, {}, channel_id=self.channel.id)]
        )
        self.assertEqual(response.status_code, 200, response.content)

    def test_update_file_unwriteable_fields(self):

        file = models.File.objects.create(**self.file_db_metadata)
        response = self.sync_changes(
            [
                generate_update_event(
                    file.id,
                    FILE,
                    {"not_a_field": "not_a_value"},
                    channel_id=self.channel.id,
                )
            ],
        )
        self.assertEqual(response.status_code, 200, response.content)

    def test_delete_file(self):

        file = models.File.objects.create(**self.file_db_metadata)

        self.client.force_authenticate(user=self.user)
        response = self.sync_changes(
            [generate_delete_event(file.id, FILE, channel_id=self.channel.id)]
        )
        self.assertEqual(response.status_code, 200, response.content)
        try:
            models.File.objects.get(id=file.id)
            self.fail("File was not deleted")
        except models.File.DoesNotExist:
            pass

    def test_delete_files(self):
        file1 = models.File.objects.create(**self.file_db_metadata)

        file2 = models.File.objects.create(**self.file_db_metadata)

        self.client.force_authenticate(user=self.user)
        response = self.sync_changes(
            [
                generate_delete_event(file1.id, FILE, channel_id=self.channel.id),
                generate_delete_event(file2.id, FILE, channel_id=self.channel.id),
            ],
        )
        self.assertEqual(response.status_code, 200, response.content)
        try:
            models.File.objects.get(id=file1.id)
            self.fail("File 1 was not deleted")
        except models.File.DoesNotExist:
            pass

        try:
            models.File.objects.get(id=file2.id)
            self.fail("File 2 was not deleted")
        except models.File.DoesNotExist:
            pass


class CRUDTestCase(StudioAPITestCase):
    @property
    def file_metadata(self):
        return {
            "id": uuid.uuid4().hex,
            "contentnode": self.channel.main_tree.get_descendants().first().id,
            "checksum": uuid.uuid4().hex,
            "preset": format_presets.AUDIO,
            "file_format": file_formats.MP3,
            "uploaded_by": self.user.id,
        }

    @property
    def file_db_metadata(self):
        return {
            "id": uuid.uuid4().hex,
            "contentnode_id": self.channel.main_tree.get_descendants().first().id,
            "checksum": uuid.uuid4().hex,
            "preset_id": format_presets.AUDIO,
            "file_format_id": file_formats.MP3,
            "uploaded_by": self.user,
        }

    def setUp(self):
        super(CRUDTestCase, self).setUp()
        self.channel = testdata.channel()
        self.user = testdata.user()
        self.channel.editors.add(self.user)

    def test_cannot_create_file(self):
        self.client.force_authenticate(user=self.user)
        file = self.file_metadata
        response = self.client.post(
            reverse("file-list"),
            file,
            format="json",
        )
        self.assertEqual(response.status_code, 405, response.content)
        try:
            models.File.objects.get(id=file["id"])
            self.fail("File was created")
        except models.File.DoesNotExist:
            pass

    def test_update_file(self):
        file = models.File.objects.create(**self.file_db_metadata)
        new_preset = format_presets.VIDEO_HIGH_RES

        self.client.force_authenticate(user=self.user)
        response = self.client.patch(
            reverse("file-detail", kwargs={"pk": file.id}),
            {"preset": new_preset},
            format="json",
        )
        self.assertEqual(response.status_code, 405, response.content)

    def test_delete_file(self):
        file = models.File.objects.create(**self.file_db_metadata)

        self.client.force_authenticate(user=self.user)
        response = self.client.delete(reverse("file-detail", kwargs={"pk": file.id}))
        self.assertEqual(response.status_code, 405, response.content)


class UploadFileURLTestCase(StudioAPITestCase):
    def setUp(self):
        super(UploadFileURLTestCase, self).setUp()
        self.user = testdata.user()
        self.file = {
            "size": 1000,
            "checksum": uuid.uuid4().hex,
            "name": "le_studio",
            "file_format": file_formats.MP3,
            "preset": format_presets.AUDIO,
            "duration": 10.123,
        }

    def test_required_keys(self):
        del self.file["name"]
        self.client.force_authenticate(user=self.user)
        response = self.client.post(
            reverse("file-upload-url"),
            self.file,
            format="json",
        )
        self.assertEqual(response.status_code, 400)

    def test_duration_invalid(self):
        self.file["duration"] = "1.23"

        self.client.force_authenticate(user=self.user)
        response = self.client.post(
            reverse("file-upload-url"),
            self.file,
            format="json",
        )

        self.assertEqual(response.status_code, 400)

    def test_duration_missing(self):
        del self.file["duration"]
        self.file["file_format"] = file_formats.EPUB
        self.file["preset"] = format_presets.EPUB

        self.client.force_authenticate(user=self.user)
        response = self.client.post(
            reverse("file-upload-url"),
            self.file,
            format="json",
        )

        self.assertEqual(response.status_code, 200)

    def test_duration_missing_but_required(self):
        del self.file["duration"]
        self.file["file_format"] = file_formats.MP4

        self.client.force_authenticate(user=self.user)
        response = self.client.post(
            reverse("file-upload-url"),
            self.file,
            format="json",
        )

        self.assertEqual(response.status_code, 400)

    def test_duration_present_but_not_allowed(self):
        self.file["file_format"] = file_formats.EPUB
        self.file["preset"] = format_presets.DOCUMENT

        self.client.force_authenticate(user=self.user)
        response = self.client.post(
            reverse("file-upload-url"),
            self.file,
            format="json",
        )

        self.assertEqual(response.status_code, 400)

    def test_duration_null(self):
        self.file["duration"] = None
        self.file["file_format"] = file_formats.EPUB
        self.file["preset"] = format_presets.EPUB

        self.client.force_authenticate(user=self.user)
        response = self.client.post(
            reverse("file-upload-url"),
            self.file,
            format="json",
        )

        self.assertEqual(response.status_code, 200)

    def test_duration_null_but_required(self):
        self.file["duration"] = None
        self.file["file_format"] = file_formats.MP4

        self.client.force_authenticate(user=self.user)
        response = self.client.post(
            reverse("file-upload-url"),
            self.file,
            format="json",
        )

        self.assertEqual(response.status_code, 400)

    def test_invalid_file_format_upload(self):
        self.client.force_authenticate(user=self.user)
        file = {
            "size": 1000,
            "checksum": uuid.uuid4().hex,
            "name": "le_studio",
            "file_format": "ppx",
            "preset": format_presets.AUDIO,
            "duration": 10.123,
        }
        response = self.client.post(
            reverse("file-upload-url"),
            file,
            format="json",
        )
        self.assertEqual(response.status_code, 400)

    def test_invalid_preset_upload(self):
        self.client.force_authenticate(user=self.user)
        file = {
            "size": 1000,
            "checksum": uuid.uuid4().hex,
            "name": "le_studio",
            "file_format": file_formats.MP3,
            "preset": "invalid_preset",  # Deliberately invalid
            "duration": 10.123,
        }
        response = self.client.post(reverse("file-upload-url"), file, format="json")
        self.assertEqual(response.status_code, 400)

    def test_mismatched_preset_upload(self):
        self.file["file_format"] = file_formats.EPUB

        self.client.force_authenticate(user=self.user)
        response = self.client.post(
            reverse("file-upload-url"),
            self.file,
            format="json",
        )

        self.assertEqual(response.status_code, 400)

    def test_insufficient_storage(self):
        self.file["size"] = 100000000000000
        self.file[
            "resumable"
        ] = True  # resumable bypasses the >500MB guard so this still exercises the quota (412) path

        self.client.force_authenticate(user=self.user)
        response = self.client.post(
            reverse("file-upload-url"),
            self.file,
            format="json",
        )

        self.assertEqual(response.status_code, 412)

    def test_upload_url(self):
        self.client.force_authenticate(user=self.user)
        response = self.client.post(
            reverse("file-upload-url"),
            self.file,
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        file = models.File.objects.get(checksum=self.file["checksum"])
        self.assertEqual(10, file.duration)

    def test_upload_url_size_over_32_bit_max(self):
        self.user.disk_space = 10 * 1024 ** 3
        self.user.save()
        self.file["size"] = 3 * 1024 ** 3
        self.file["resumable"] = True

        self.client.force_authenticate(user=self.user)
        response = self.client.post(
            reverse("file-upload-url"),
            self.file,
            format="json",
        )

        self.assertEqual(response.status_code, 200, response.content)
        file = models.File.objects.get(checksum=self.file["checksum"])
        self.assertEqual(file.file_size, 3 * 1024 ** 3)

    def test_upload_url_doesnot_sets_contentnode(self):
        self.client.force_authenticate(user=self.user)
        response = self.client.post(
            reverse("file-upload-url"),
            self.file,
            format="json",
        )
        file = models.File.objects.get(checksum=self.file["checksum"])
        self.assertEqual(response.status_code, 200)
        self.assertEqual(file.contentnode, None)

    def test_duration_zero(self):
        self.file["duration"] = 0

        self.client.force_authenticate(user=self.user)
        response = self.client.post(
            reverse("file-upload-url"),
            self.file,
            format="json",
        )

        self.assertEqual(response.status_code, 400)

    def test_fractional_size_rejected(self):
        s = FileUploadURLSerializer(data={**self.file, "size": 1000.5})
        assert not s.is_valid()
        assert "size" in s.errors

    def test_large_non_resumable_rejected(self):
        self.file["size"] = MAX_NON_RESUMABLE_UPLOAD_SIZE + 1
        self.client.force_authenticate(user=self.user)
        resp = self.client.post(reverse("file-upload-url"), self.file, format="json")
        assert resp.status_code == 400

    def test_large_resumable_allowed(self):
        self.user.disk_space = 10 * 1024 * 1024 * 1024
        self.user.save()
        self.file["size"] = MAX_NON_RESUMABLE_UPLOAD_SIZE + 1
        self.file["resumable"] = True
        self.client.force_authenticate(user=self.user)
        resp = self.client.post(reverse("file-upload-url"), self.file, format="json")
        assert resp.status_code == 200


class ContentIDTestCase(SyncTestMixin, StudioAPITestCase):
    def setUp(self):
        super(ContentIDTestCase, self).setUp()
        self.channel = testdata.channel()
        self.user = testdata.user()
        self.channel.editors.add(self.user)
        self.client.force_authenticate(user=self.user)

    def _get_file_metadata(self):
        return {
            "size": 2500,
            "checksum": uuid.uuid4().hex,
            "name": "le_studio_file",
            "file_format": file_formats.MP3,
            "preset": format_presets.AUDIO,
            "duration": 17,
        }

    def _upload_file_to_contentnode(self, file_metadata=None, contentnode_id=None):
        """
        This method mimics the frontend file upload process which is a two-step
        process for the backend.
        First, file's upload URL is fetched and then that file's ORM object is updated
        to point to the contentnode.
        """
        file = file_metadata or self._get_file_metadata()
        self.client.post(
            reverse("file-upload-url"),
            file,
            format="json",
        )
        file_from_db = models.File.objects.get(checksum=file["checksum"])
        self.sync_changes(
            [
                generate_update_event(
                    file_from_db.id,
                    FILE,
                    {
                        "contentnode": contentnode_id
                        or self.channel.main_tree.get_descendants().first().id
                    },
                    channel_id=self.channel.id,
                )
            ],
        )
        file_from_db.refresh_from_db()
        return file_from_db

    def _delete_file_from_contentnode(self, file_from_db):
        self.sync_changes(
            [
                generate_delete_event(
                    file_from_db.id, FILE, channel_id=self.channel.id
                ),
            ],
        )

    def test_content_id__same_on_copy_file_node(self):
        file = self._upload_file_to_contentnode()
        file_contentnode_copy = file.contentnode.copy_to(target=self.channel.main_tree)

        # Assert content_id same after copying.
        file.contentnode.refresh_from_db()
        file_contentnode_copy.refresh_from_db()
        self.assertEqual(file.contentnode.content_id, file_contentnode_copy.content_id)

    def test_content_id__changes_on_upload_file_to_node(self):
        file = self._upload_file_to_contentnode()
        file_contentnode_copy = file.contentnode.copy_to(target=self.channel.main_tree)

        # Upload a new file to the copied contentnode.
        self._upload_file_to_contentnode(contentnode_id=file_contentnode_copy.id)

        # Assert after new file upload, content_id changes.
        file.contentnode.refresh_from_db()
        file_contentnode_copy.refresh_from_db()
        self.assertNotEqual(
            file.contentnode.content_id, file_contentnode_copy.content_id
        )

    def test_content_id__changes_on_delete_file_from_node(self):
        file = self._upload_file_to_contentnode()
        file_contentnode_copy = file.contentnode.copy_to(target=self.channel.main_tree)

        # Delete file from the copied contentnode.
        self._delete_file_from_contentnode(
            file_from_db=file_contentnode_copy.files.first()
        )

        # Assert after deleting file, content_id changes.
        file.contentnode.refresh_from_db()
        file_contentnode_copy.refresh_from_db()
        self.assertNotEqual(
            file.contentnode.content_id, file_contentnode_copy.content_id
        )

    def test_content_id__doesnot_changes_on_update_original_file_node(self):
        file = self._upload_file_to_contentnode()
        file.contentnode.copy_to(target=self.channel.main_tree)

        # Upload and delete file from the original contentnode.
        content_id_before_updates = file.contentnode.content_id
        self._upload_file_to_contentnode(contentnode_id=file.contentnode.id)
        self._delete_file_from_contentnode(file_from_db=file)

        # Assert after changes to original contentnode, content_id remains same.
        file.contentnode.refresh_from_db()
        content_id_after_updates = file.contentnode.content_id
        self.assertEqual(content_id_before_updates, content_id_after_updates)

    def test_content_id__doesnot_update_if_unique(self):
        file = self._upload_file_to_contentnode()
        file_contentnode_copy = file.contentnode.copy_to(target=self.channel.main_tree)

        # Upload a new file to the copied contentnode.
        self._upload_file_to_contentnode(contentnode_id=file_contentnode_copy.id)
        file_contentnode_copy.refresh_from_db()
        content_id_after_first_update = file_contentnode_copy.content_id

        # Upload another new file to the copied contentnode. At this point,
        # the content_id of copied node is already unique so it should not be updated.
        self._upload_file_to_contentnode(contentnode_id=file_contentnode_copy.id)
        file_contentnode_copy.refresh_from_db()
        content_id_after_second_update = file_contentnode_copy.content_id

        self.assertEqual(content_id_after_first_update, content_id_after_second_update)

    def test_content_id__thumbnails_dont_update_content_id(self):
        file = self._upload_file_to_contentnode()
        file_contentnode_copy = file.contentnode.copy_to(target=self.channel.main_tree)

        thumbnail_file_meta_1 = self._get_file_metadata()
        thumbnail_file_meta_2 = self._get_file_metadata()
        thumbnail_file_meta_1.update(
            {
                "preset": format_presets.AUDIO_THUMBNAIL,
                "file_format": file_formats.JPEG,
            }
        )
        del thumbnail_file_meta_1["duration"]
        thumbnail_file_meta_2.update(
            {
                "preset": format_presets.AUDIO_THUMBNAIL,
                "file_format": file_formats.JPEG,
            }
        )
        del thumbnail_file_meta_2["duration"]

        # Upload thumbnail to original contentnode and copied contentnode.
        # content_id should remain same for both these nodes.
        original_node_content_id_before_upload = file.contentnode.content_id
        copied_node_content_id_before_upload = file_contentnode_copy.content_id
        self._upload_file_to_contentnode(
            file_metadata=thumbnail_file_meta_1, contentnode_id=file.contentnode.id
        )
        self._upload_file_to_contentnode(
            file_metadata=thumbnail_file_meta_2, contentnode_id=file_contentnode_copy.id
        )

        # Assert content_id is same after uploading thumbnails to nodes.
        file.contentnode.refresh_from_db()
        file_contentnode_copy.refresh_from_db()
        original_node_content_id_after_upload = file.contentnode.content_id
        copied_node_content_id_after_upload = file_contentnode_copy.content_id

        self.assertEqual(
            original_node_content_id_before_upload,
            original_node_content_id_after_upload,
        )
        self.assertEqual(
            copied_node_content_id_before_upload, copied_node_content_id_after_upload
        )


class ResumableUploadURLTestCase(StudioAPITestCase):
    def setUp(self):
        super(ResumableUploadURLTestCase, self).setUp()
        self.user = testdata.user()
        # Give user enough quota to handle resumable uploads
        self.user.disk_space = 10 * 1024 * 1024 * 1024
        self.user.save()
        self.file = {
            "size": 1000,
            "checksum": uuid.uuid4().hex,
            "name": "le_studio",
            "file_format": file_formats.MP3,
            "preset": format_presets.AUDIO,
            "duration": 10.123,
            "resumable": True,
        }

    @override_settings(GCS_EMULATOR_HOST=None)
    @mock.patch("contentcuration.viewsets.file.default_storage")
    def test_resumable_returns_session_when_not_stored(self, mock_storage):
        mock_storage.get_stored_object_md5.return_value = None
        mock_storage.create_resumable_upload_session.return_value = (
            "https://session.url"
        )
        self.client.force_authenticate(user=self.user)
        resp = self.client.post(reverse("file-upload-url"), self.file, format="json")
        assert resp.status_code == 200
        data = resp.json()
        assert data["resumable"] is True
        assert data["uploadURL"] == "https://session.url"
        assert data["alreadyUploaded"] is False
        assert "file" in data
        assert data["file"]["id"]
        mock_storage.create_resumable_upload_session.assert_called_once()

    @mock.patch("contentcuration.viewsets.file.default_storage")
    def test_resumable_skips_when_already_stored(self, mock_storage):
        mock_storage.get_stored_object_md5.return_value = self.file["checksum"]
        self.client.force_authenticate(user=self.user)
        resp = self.client.post(reverse("file-upload-url"), self.file, format="json")
        data = resp.json()
        assert data["resumable"] is True and data["alreadyUploaded"] is True
        assert data["uploadURL"] is None
        assert "file" in data
        assert data["file"]["id"]
        mock_storage.create_resumable_upload_session.assert_not_called()

    def test_emulator_upload_url_uses_request_hostname(self):
        port = urlsplit(settings.GCS_EMULATOR_HOST).port
        self.client.force_authenticate(user=self.user)
        for resumable in (True, False):
            with self.subTest(resumable=resumable):
                self.file["resumable"] = resumable
                response = self.client.post(
                    reverse("file-upload-url"),
                    self.file,
                    format="json",
                    HTTP_HOST="studio.example:8080",
                )
                self.assertTrue(
                    response.json()["uploadURL"].startswith(
                        "http://studio.example:{}/upload/storage/v1/b/content/o?".format(
                            port
                        )
                    )
                )

    @override_settings(GCS_PUBLIC_PORT="45678")
    def test_emulator_upload_url_uses_public_port(self):
        self.client.force_authenticate(user=self.user)
        response = self.client.post(
            reverse("file-upload-url"),
            self.file,
            format="json",
            HTTP_HOST="studio.example:8080",
        )
        self.assertTrue(
            response.json()["uploadURL"].startswith(
                "http://studio.example:45678/upload/storage/v1/b/content/o?"
            )
        )

    def test_resumable_upload_to_emulator(self):
        content = uuid.uuid4().bytes
        self.file["size"] = len(content)
        self.file["checksum"] = hashlib.md5(content).hexdigest()
        self.client.force_authenticate(user=self.user)
        response = self.client.post(
            reverse("file-upload-url"),
            self.file,
            format="json",
            HTTP_HOST="{}:8080".format(urlsplit(settings.GCS_EMULATOR_HOST).hostname),
        )
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertTrue(data["resumable"])
        self.assertTrue(data["uploadURL"].startswith(settings.GCS_EMULATOR_HOST + "/"))
        saved = models.File.objects.get(pk=data["file"]["id"])
        self.addCleanup(default_storage.delete, saved.file_on_disk.name)
        upload = requests.put(data["uploadURL"], data=content, timeout=30)
        upload.raise_for_status()
        with saved.file_on_disk.open("rb") as stored:
            self.assertEqual(stored.read(), content)
        repeat = self.client.post(reverse("file-upload-url"), self.file, format="json")
        self.assertEqual(repeat.status_code, 200)
        self.assertTrue(repeat.json()["alreadyUploaded"])
        self.assertIsNone(repeat.json()["uploadURL"])
