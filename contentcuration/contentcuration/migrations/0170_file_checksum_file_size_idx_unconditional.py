from django.db import migrations
from django.db import models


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
    ]
