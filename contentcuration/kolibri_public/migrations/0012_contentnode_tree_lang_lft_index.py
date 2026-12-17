from django.contrib.postgres.operations import AddIndexConcurrently
from django.db import migrations
from django.db import models


class Migration(migrations.Migration):

    atomic = False

    dependencies = [
        ("kolibri_public", "0011_contentnode_modality"),
    ]

    operations = [
        AddIndexConcurrently(
            model_name="contentnode",
            index=models.Index(
                condition=models.Q(available=True),
                fields=["tree_id", "lang", "lft"],
                name="kolibri_pub_tree_lang_lft_idx",
            ),
        ),
    ]
