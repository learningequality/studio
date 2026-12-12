from le_utils.constants import content_kinds

from contentcuration.tests.utils.migration_test_case import MigrationTestCase


class DeleteSlideshowNodesMigrationTestCase(MigrationTestCase):
    app = "contentcuration"
    migrate_from = "0171_remove_slideshowslide"
    migrate_to = "0172_delete_slideshow_nodes"

    def setUpBeforeMigration(self, apps):
        ContentKind = apps.get_model("contentcuration", "ContentKind")
        ContentNode = apps.get_model("contentcuration", "ContentNode")
        File = apps.get_model("contentcuration", "File")

        for kind in (
            content_kinds.TOPIC,
            "slideshow",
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
            kind_id="slideshow",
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

    def test_deletes_only_slideshow_nodes_and_their_files(self):
        ContentNode = self.apps.get_model("contentcuration", "ContentNode")
        File = self.apps.get_model("contentcuration", "File")

        nodes = ContentNode.objects.filter(
            id__in=[self.root_id, self.slideshow_id, self.document_id]
        )
        files = File.objects.filter(
            id__in=[self.slideshow_file_id, self.document_file_id]
        )
        self.assertCountEqual(
            nodes.values_list("id", flat=True), [self.root_id, self.document_id]
        )
        self.assertCountEqual(
            files.values_list("id", flat=True), [self.document_file_id]
        )
