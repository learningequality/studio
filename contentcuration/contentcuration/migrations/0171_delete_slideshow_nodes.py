from django.db import migrations


def delete_slideshow_nodes(apps, schema_editor):
    ContentNode = apps.get_model("contentcuration", "ContentNode")

    ContentNode.objects.filter(kind_id="slideshow").delete()


class Migration(migrations.Migration):

    dependencies = [
        ("contentcuration", "0170_remove_slideshowslide"),
    ]

    operations = [
        migrations.RunPython(
            delete_slideshow_nodes, reverse_code=migrations.RunPython.noop
        ),
    ]
