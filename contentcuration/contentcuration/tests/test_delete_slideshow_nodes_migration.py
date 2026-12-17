from le_utils.constants import content_kinds

from contentcuration.tests.utils.migration_test_case import MigrationTestCase


class DeleteSlideshowNodesMigrationTestCase(MigrationTestCase):
    app = "contentcuration"
    migrate_from = "0170_remove_slideshowslide"
    migrate_to = "0171_delete_slideshow_nodes"

    def setUpBeforeMigration(self, apps):
        ContentKind = apps.get_model("contentcuration", "ContentKind")
        ContentNode = apps.get_model("contentcuration", "ContentNode")
        File = apps.get_model("contentcuration", "File")

        for kind in (
            content_kinds.TOPIC,
            content_kinds.SLIDESHOW,
            content_kinds.DOCUMENT,
        ):
            ContentKind.objects.get_or_create(kind=kind)

        root = ContentNode.objects.create(
            title="root",
            kind_id=content_kinds.TOPIC,
            tree_id=1,
            lft=1,
            rght=6,
            level=0,
        )
        slideshow = ContentNode.objects.create(
            title="slideshow",
            kind_id=content_kinds.SLIDESHOW,
            parent=root,
            tree_id=1,
            lft=2,
            rght=3,
            level=1,
        )
        document = ContentNode.objects.create(
            title="document",
            kind_id=content_kinds.DOCUMENT,
            parent=root,
            tree_id=1,
            lft=4,
            rght=5,
            level=1,
        )
        self.root_id = root.id
        self.slideshow_id = slideshow.id
        self.document_id = document.id
        self.slideshow_file_id = File.objects.create(contentnode=slideshow).id
        self.document_file_id = File.objects.create(contentnode=document).id

    def test_slideshow_nodes_and_their_files_are_deleted(self):
        ContentNode = self.apps.get_model("contentcuration", "ContentNode")
        File = self.apps.get_model("contentcuration", "File")

        self.assertFalse(ContentNode.objects.filter(id=self.slideshow_id).exists())
        self.assertFalse(File.objects.filter(id=self.slideshow_file_id).exists())

    def test_other_nodes_and_files_are_kept(self):
        ContentNode = self.apps.get_model("contentcuration", "ContentNode")
        File = self.apps.get_model("contentcuration", "File")

        self.assertEqual(
            ContentNode.objects.filter(id__in=[self.root_id, self.document_id]).count(),
            2,
        )
        self.assertTrue(File.objects.filter(id=self.document_file_id).exists())
