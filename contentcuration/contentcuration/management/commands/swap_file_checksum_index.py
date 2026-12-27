from django.core.management.base import BaseCommand
from django.db import connection

from contentcuration.models import File
from contentcuration.models import FILE_DISTINCT_INDEX_NAME

TEMP_INDEX_NAME = "file_checksum_file_size_tmp_idx"


def _is_ready(cursor, table, name):
    cursor.execute(
        """
        SELECT 1
        FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
        WHERE i.indrelid = %s::regclass AND c.relname = %s
        AND i.indisvalid AND i.indpred IS NULL
        """,
        [table, name],
    )
    return cursor.fetchone() is not None


class Command(BaseCommand):
    help = "Replace the partial file_checksum_file_size_idx with an unconditional one, concurrently."

    def handle(self, *args, **options):
        quote = connection.ops.quote_name
        table = File._meta.db_table
        target = quote(FILE_DISTINCT_INDEX_NAME)
        temp = quote(TEMP_INDEX_NAME)

        with connection.cursor() as cursor:
            if _is_ready(cursor, table, FILE_DISTINCT_INDEX_NAME):
                self.stdout.write("index already unconditional, nothing to do")
                return

            if not _is_ready(cursor, table, TEMP_INDEX_NAME):
                self.stdout.write("building {}".format(TEMP_INDEX_NAME))
                cursor.execute("DROP INDEX CONCURRENTLY IF EXISTS {}".format(temp))
                cursor.execute(
                    "CREATE INDEX CONCURRENTLY {} ON {} (checksum, file_size)".format(
                        temp, quote(table)
                    )
                )

            self.stdout.write("swapping in {}".format(FILE_DISTINCT_INDEX_NAME))
            cursor.execute("DROP INDEX CONCURRENTLY IF EXISTS {}".format(target))
            cursor.execute("ALTER INDEX {} RENAME TO {}".format(temp, target))

        self.stdout.write("swap complete")
