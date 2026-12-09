from io import StringIO

from django.core.management import call_command
from django.db import connection
from django.db import IntegrityError
from django.test import TransactionTestCase
from django.test.utils import CaptureQueriesContext

from contentcuration.management.commands.swap_file_checksum_index import (
    TEMP_INDEX_NAME,
)
from contentcuration.models import File
from contentcuration.models import FILE_DISTINCT_INDEX_NAME

TABLE = File._meta.db_table
PARTIAL_WHERE = "WHERE file_size IS NOT NULL"


def _execute(sql):
    with connection.cursor() as cursor:
        cursor.execute(sql)


def get_index_states():
    with connection.cursor() as cursor:
        cursor.execute(
            """
            SELECT c.relname, c.oid, i.indisvalid, i.indisunique, i.indpred IS NULL, pg_get_indexdef(c.oid)
            FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
            WHERE i.indrelid = %s::regclass AND c.relname IN (%s, %s)
            """,
            [TABLE, FILE_DISTINCT_INDEX_NAME, TEMP_INDEX_NAME],
        )
        return {
            row[0]: {
                "oid": row[1],
                "valid": row[2],
                "unique": row[3],
                "unconditional": row[4],
                "definition": row[5],
            }
            for row in cursor.fetchall()
        }


def get_checksum_file_size_index_names():
    with connection.cursor() as cursor:
        cursor.execute(
            """
            SELECT c.relname
            FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
            WHERE i.indrelid = %s::regclass
            AND pg_get_indexdef(c.oid) LIKE '%%(checksum, file_size)%%'
            """,
            [TABLE],
        )
        return [row[0] for row in cursor.fetchall()]


def create_index(name, where="", unique=False):
    _execute(
        "CREATE {}INDEX CONCURRENTLY IF NOT EXISTS {} ON {} (checksum, file_size) {}".format(
            "UNIQUE " if unique else "", name, TABLE, where
        )
    )


def drop_indexes(*names):
    for name in names:
        _execute("DROP INDEX CONCURRENTLY IF EXISTS {}".format(name))


class SwapFileChecksumIndexTestCase(TransactionTestCase):
    def setUp(self):
        super().setUp()
        drop_indexes(TEMP_INDEX_NAME, FILE_DISTINCT_INDEX_NAME)
        self.addCleanup(self._restore_target)

    def _restore_target(self):
        drop_indexes(TEMP_INDEX_NAME)
        create_index(FILE_DISTINCT_INDEX_NAME, PARTIAL_WHERE)

    def _create_invalid_index(self, name, where=""):
        File.objects.bulk_create(
            [File(checksum="a" * 32, file_size=10) for _ in range(2)]
        )
        with self.assertRaises(IntegrityError):
            create_index(name, where, unique=True)
        self.assertFalse(get_index_states()[name]["valid"])

    def _run_command(self):
        call_command("swap_file_checksum_index", stdout=StringIO())

    def _assert_swapped(self):
        target = get_index_states()[FILE_DISTINCT_INDEX_NAME]
        self.assertTrue(target["valid"])
        self.assertTrue(target["unconditional"])
        self.assertTrue(
            target["definition"].endswith("USING btree (checksum, file_size)"),
            target["definition"],
        )
        self.assertEqual(
            get_checksum_file_size_index_names(), [FILE_DISTINCT_INDEX_NAME]
        )
        return target

    def test_runs_only_concurrent_index_ddl(self):
        create_index(FILE_DISTINCT_INDEX_NAME, PARTIAL_WHERE)

        with CaptureQueriesContext(connection) as queries:
            self._run_command()

        statements = [query["sql"].upper() for query in queries.captured_queries]
        creates = [sql for sql in statements if "CREATE INDEX" in sql]
        drops = [sql for sql in statements if "DROP INDEX" in sql]
        self.assertTrue(creates)
        self.assertTrue(drops)
        for sql in creates + drops:
            self.assertIn("CONCURRENTLY", sql)

    def test_rebuilds_invalid_temp_index(self):
        create_index(FILE_DISTINCT_INDEX_NAME, PARTIAL_WHERE)
        self._create_invalid_index(TEMP_INDEX_NAME)

        self._run_command()

        self.assertFalse(self._assert_swapped()["unique"])

    def test_reuses_built_temp_index(self):
        create_index(FILE_DISTINCT_INDEX_NAME, PARTIAL_WHERE)
        create_index(TEMP_INDEX_NAME)
        temp_oid = get_index_states()[TEMP_INDEX_NAME]["oid"]

        self._run_command()

        self.assertEqual(self._assert_swapped()["oid"], temp_oid)

    def test_drops_invalid_partial_target(self):
        self._create_invalid_index(FILE_DISTINCT_INDEX_NAME, PARTIAL_WHERE)
        create_index(TEMP_INDEX_NAME)
        temp_oid = get_index_states()[TEMP_INDEX_NAME]["oid"]

        self._run_command()

        self.assertEqual(self._assert_swapped()["oid"], temp_oid)

    def test_renames_temp_when_target_missing(self):
        create_index(TEMP_INDEX_NAME)
        temp_oid = get_index_states()[TEMP_INDEX_NAME]["oid"]

        self._run_command()

        self.assertEqual(self._assert_swapped()["oid"], temp_oid)

    def test_completed_swap_is_unchanged(self):
        create_index(FILE_DISTINCT_INDEX_NAME, PARTIAL_WHERE)
        self._run_command()
        target_oid = get_index_states()[FILE_DISTINCT_INDEX_NAME]["oid"]

        self._run_command()

        self.assertEqual(self._assert_swapped()["oid"], target_oid)
