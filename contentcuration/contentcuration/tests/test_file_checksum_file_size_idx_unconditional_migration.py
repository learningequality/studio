from django.db import connection

from contentcuration.models import FILE_DISTINCT_INDEX_NAME
from contentcuration.tests.utils.migration_test_case import MigrationTestCase


def is_index_unconditional():
    with connection.cursor() as cursor:
        cursor.execute(
            """
            SELECT i.indpred IS NULL
            FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
            WHERE i.indrelid = 'contentcuration_file'::regclass AND c.relname = %s
            """,
            [FILE_DISTINCT_INDEX_NAME],
        )
        return cursor.fetchone()[0]


class UnconditionalIndexMigrationTestCase(MigrationTestCase):
    app = "contentcuration"
    migrate_from = "0169_file_size_bigint_swap"
    migrate_to = "0170_file_checksum_file_size_idx_unconditional"


class EmptyTableTestCase(UnconditionalIndexMigrationTestCase):
    def setUpBeforeMigration(self, apps):
        self.assertFalse(is_index_unconditional())

    def test_index_is_unconditional(self):
        self.assertTrue(is_index_unconditional())


class PopulatedTableTestCase(UnconditionalIndexMigrationTestCase):
    def setUpBeforeMigration(self, apps):
        apps.get_model("contentcuration", "File").objects.create(
            checksum="a" * 32, file_size=10
        )

    def test_index_stays_partial(self):
        self.assertFalse(is_index_unconditional())
