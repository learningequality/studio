from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ("contentcuration", "0170_file_checksum_file_size_idx_unconditional"),
        ("contentcuration", "0171_merge_file_size_bigint_swap"),
    ]

    operations = []
