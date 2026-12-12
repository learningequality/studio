from django.core.management import call_command
from django.db import connection
from django.db.utils import OperationalError
from django.test import TransactionTestCase

APP = "contentcuration"
MIGRATE_FROM = "0169_file_size_bigint_swap"
MIGRATE_TO = "0170_remove_slideshowslide"

LOCK_NOT_AVAILABLE = "55P03"


def _scalar(sql, params=None):
    with connection.cursor() as cursor:
        cursor.execute(sql, params)
        row = cursor.fetchone()
        return row[0] if row else None


def _table_exists(table):
    return _scalar("SELECT to_regclass(%s)", [table]) is not None


def _column_exists(table, column):
    return bool(
        _scalar(
            """
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = %s AND column_name = %s
            """,
            [table, column],
        )
    )


def _lock_timeout_and_session_default():
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT setting, reset_val FROM pg_settings WHERE name = 'lock_timeout'"
        )
        return cursor.fetchone()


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
        lock_timeout, session_default = _lock_timeout_and_session_default()
        self.assertEqual(lock_timeout, session_default)

    def test_fails_fast_when_file_table_is_locked(self):
        locker = connection.get_new_connection(connection.get_connection_params())
        try:
            with locker.cursor() as cursor:
                cursor.execute("LOCK TABLE contentcuration_file IN ACCESS SHARE MODE")
            with connection.cursor() as cursor:
                cursor.execute("SET statement_timeout = '30s'")
            try:
                with self.assertRaises(OperationalError) as caught:
                    _migrate(MIGRATE_TO)
            finally:
                with connection.cursor() as cursor:
                    cursor.execute("RESET statement_timeout")
                locker.rollback()

            self.assertEqual(caught.exception.__cause__.pgcode, LOCK_NOT_AVAILABLE)
            self.assertTrue(
                _column_exists("contentcuration_file", "slideshow_slide_id")
            )
        finally:
            locker.close()
