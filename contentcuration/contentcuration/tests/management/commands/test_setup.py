from unittest.mock import patch

from django.core.management import call_command

from contentcuration.models import Channel
from contentcuration.models import ContentNode
from contentcuration.tests.base import StudioTestCase


class SetupTestCase(StudioTestCase):
    def test_failed_publish_leaves_no_seeded_channels(self):
        with patch(
            "contentcuration.management.commands.setup.publish_channel",
            side_effect=RuntimeError,
        ):
            with self.assertRaises(RuntimeError):
                call_command("setup")
        self.assertFalse(Channel.objects.filter(name="Published Channel").exists())
        self.assertFalse(ContentNode.objects.filter(title="Sample Audio").exists())
