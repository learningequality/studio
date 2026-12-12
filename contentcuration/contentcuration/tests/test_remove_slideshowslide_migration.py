from django.core.management import call_command
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.db.utils import OperationalError
from django.test import TransactionTestCase

APP = "contentcuration"
MIGRATE_FROM = "0170_file_checksum_file_size_idx_unconditional"
MIGRATE_TO = "0171_remove_slideshowslide"

LOCK_NOT_AVAILABLE = "55P03"


def _table_exists(table):
    return table in connection.introspection.table_names()


def _column_exists(table, column):
    with connection.cursor() as cursor:
        description = connection.introspection.get_table_description(cursor, table)
    return column in [field.name for field in description]


def _lock_timeout_is_session_default():
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT setting = reset_val FROM pg_settings WHERE name = 'lock_timeout'"
        )
        return cursor.fetchone()[0]


def _execute(sql):
    with connection.cursor() as cursor:
        cursor.execute(sql)


def _migrate(target):
    call_command("migrate", APP, target, verbosity=0)


class RemoveSlideshowSlideMigrationTestCase(TransactionTestCase):
    def setUp(self):
        self.addCleanup(call_command, "migrate", verbosity=0)
        _migrate(MIGRATE_FROM)

    def test_drops_table_column_and_index(self):
        _migrate(MIGRATE_TO)

        self.assertFalse(_table_exists("contentcuration_slideshowslide"))
        self.assertFalse(_column_exists("contentcuration_file", "slideshow_slide_id"))
        self.assertTrue(_lock_timeout_is_session_default())

    def test_deletes_only_slide_files(self):
        executor = MigrationExecutor(connection)
        apps = executor.loader.project_state([(APP, MIGRATE_FROM)]).apps
        File = apps.get_model(APP, "File")
        SlideshowSlide = apps.get_model(APP, "SlideshowSlide")
        slide_file = File.objects.create(
            slideshow_slide=SlideshowSlide.objects.create()
        )
        other_file = File.objects.create()

        _migrate(MIGRATE_TO)

        remaining = File.objects.filter(id__in=[slide_file.id, other_file.id])
        self.assertEqual(list(remaining.values_list("id", flat=True)), [other_file.id])

    def test_fails_fast_when_file_table_is_locked(self):
        locker = connection.get_new_connection(connection.get_connection_params())
        self.addCleanup(locker.close)
        with locker.cursor() as cursor:
            cursor.execute("LOCK TABLE contentcuration_file IN ACCESS SHARE MODE")
        _execute("SET statement_timeout = '30s'")
        self.addCleanup(_execute, "RESET statement_timeout")

        with self.assertRaises(OperationalError) as caught:
            _migrate(MIGRATE_TO)

        self.assertEqual(caught.exception.__cause__.pgcode, LOCK_NOT_AVAILABLE)
        self.assertTrue(_column_exists("contentcuration_file", "slideshow_slide_id"))
