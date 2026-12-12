from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ("contentcuration", "0169_file_size_bigint_swap"),
    ]

    operations = [
        migrations.RunSQL(
            "SET LOCAL lock_timeout = '5s';", reverse_sql=migrations.RunSQL.noop
        ),
        migrations.RemoveField(
            model_name="file",
            name="slideshow_slide",
        ),
        migrations.DeleteModel(
            name="SlideshowSlide",
        ),
    ]
