from django.db import migrations
from django.db import models


def _recreate_index_if_empty(schema_editor, where):
    with schema_editor.connection.cursor() as cursor:
        cursor.execute("SELECT EXISTS (SELECT 1 FROM contentcuration_file)")
        if cursor.fetchone()[0]:
            return
    schema_editor.execute("DROP INDEX IF EXISTS file_checksum_file_size_idx")
    schema_editor.execute(
        "CREATE INDEX file_checksum_file_size_idx"
        " ON contentcuration_file (checksum, file_size){}".format(where)
    )


def make_index_unconditional(apps, schema_editor):
    _recreate_index_if_empty(schema_editor, "")


def make_index_partial(apps, schema_editor):
    _recreate_index_if_empty(schema_editor, " WHERE file_size IS NOT NULL")


class Migration(migrations.Migration):

    dependencies = [
        ("contentcuration", "0169_file_size_bigint_swap"),
    ]

    operations = [
        migrations.SeparateDatabaseAndState(
            state_operations=[
                migrations.RemoveIndex(
                    model_name="file",
                    name="file_checksum_file_size_idx",
                ),
                migrations.AddIndex(
                    model_name="file",
                    index=models.Index(
                        fields=["checksum", "file_size"],
                        name="file_checksum_file_size_idx",
                    ),
                ),
            ],
            database_operations=[],
        ),
        migrations.RunPython(
            make_index_unconditional,
            reverse_code=make_index_partial,
        ),
    ]
