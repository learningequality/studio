from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ("contentcuration", "0170_file_checksum_file_size_idx_unconditional"),
    ]

    operations = [
        migrations.RunSQL(
            "SET LOCAL lock_timeout = '5s';", reverse_sql=migrations.RunSQL.noop
        ),
        migrations.RunSQL(
            "DELETE FROM contentcuration_file WHERE slideshow_slide_id IS NOT NULL;",
            reverse_sql=migrations.RunSQL.noop,
        ),
        migrations.RemoveField(
            model_name="file",
            name="slideshow_slide",
        ),
        migrations.DeleteModel(
            name="SlideshowSlide",
        ),
    ]
