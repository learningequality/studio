"""
All task functions decorated with `app.task` transform the function to an instance of
`contentcuration.utils.celery.tasks.CeleryTask`. See the methods of that class for enqueuing and fetching results of
the tasks.
"""
import logging
import time
import zlib
from contextlib import ExitStack

from celery.utils.log import get_task_logger
from django.conf import settings
from django.core.mail import EmailMessage
from django.template.loader import render_to_string
from django.utils.translation import override
from kolibri_public.utils.export_channel_to_kolibri_public import (
    sync_channel_to_kolibri_public,
)

from contentcuration.celery import app
from contentcuration.constants.locking import CHANNEL_CHANGE_LOCK
from contentcuration.constants.locking import USER_CHANGE_LOCK
from contentcuration.db.advisory_lock import AdvisoryLockBusy
from contentcuration.db.advisory_lock import try_session_advisory_lock
from contentcuration.models import Change
from contentcuration.models import ContentNode
from contentcuration.models import User
from contentcuration.utils.csv_writer import write_user_csv
from contentcuration.utils.nodes import calculate_resource_size
from contentcuration.utils.nodes import generate_diff
from contentcuration.viewsets.user import AdminUserFilter


logger = get_task_logger(__name__)


def channel_lock_key(channel_id):
    # crc32 collisions let two channels share a lock, at odds of 2**-32 per pair
    # of channels with tasks running at once; the loser's changes wait for that
    # channel's next sync.
    return zlib.crc32(channel_id.encode("utf-8"))


def _apply_changes_exclusively(task, changes_qs, key1, key2):
    from contentcuration.viewsets.sync.base import apply_changes

    with ExitStack() as stack:
        try:
            stack.enter_context(try_session_advisory_lock(key1, key2=key2))
        except AdvisoryLockBusy:
            logger.info(f"Skipping {task.name}: another task holds lock {key1}, {key2}")
            return
        apply_changes(changes_qs)
    if changes_qs.exists():
        task.requeue()


@app.task(bind=True, name="apply_user_changes")
def apply_user_changes_task(self, user_id):
    """
    :type self: contentcuration.utils.celery.tasks.CeleryTask
    :param user_id: The user ID for which to process changes
    """
    changes_qs = Change.objects.filter(
        applied=False, errored=False, user_id=user_id, channel__isnull=True
    )
    _apply_changes_exclusively(self, changes_qs, USER_CHANGE_LOCK, user_id)


@app.task(bind=True, name="apply_channel_changes")
def apply_channel_changes_task(self, channel_id):
    """
    :type self: contentcuration.utils.celery.tasks.CeleryTask
    :param channel_id: The channel ID for which to process changes
    """
    changes_qs = Change.objects.filter(
        applied=False, errored=False, channel_id=channel_id
    )
    _apply_changes_exclusively(
        self, changes_qs, CHANNEL_CHANGE_LOCK, channel_lock_key(channel_id)
    )


class CustomEmailMessage(EmailMessage):
    """
    jayoshih: There's an issue with the django postmark backend where
    _build_message attempts to attach files as base64. However,
    the django EmailMessage attach method makes all content with a text/*
    mimetype to be encoded as a string, causing `base64.b64encode(content)`
    to fail. This is a workaround to ensure that content is still encoded as
    bytes when it comes to encoding the attachment as base64
    """

    def attach(self, filename=None, content=None, mimetype=None):
        if filename is None:
            raise AssertionError
        if content is None:
            raise AssertionError
        if mimetype is None:
            raise AssertionError
        self.attachments.append((filename, content, mimetype))


@app.task(name="generateusercsv_task")
def generateusercsv_task(user_id, language=settings.LANGUAGE_CODE):
    with override(language):
        user = User.objects.get(pk=user_id)
        csv_path = write_user_csv(user)
        subject = render_to_string("export/user_csv_email_subject.txt", {})
        subject = "".join(subject.splitlines())
        message = render_to_string(
            "export/user_csv_email.txt",
            {
                "legal_email": settings.POLICY_EMAIL,
                "user": user,
                "edit_channels": user.editable_channels.values("name", "id"),
                "view_channels": user.view_only_channels.values("name", "id"),
            },
        )

        email = CustomEmailMessage(
            subject, message, settings.DEFAULT_FROM_EMAIL, [user.email]
        )
        email.encoding = "utf-8"
        email.attach_file(csv_path, mimetype="text/csv")

        email.send()


@app.task(name="deletetree_task")
def deletetree_task(tree_id):
    ContentNode.objects.filter(tree_id=tree_id).delete()


@app.task(name="sync_channel_to_kolibri_public_task")
def sync_channel_to_kolibri_public_task(channel_id):
    sync_channel_to_kolibri_public(channel_id)


@app.task(name="getnodedetails_task")
def getnodedetails_task(node_id):
    node = ContentNode.objects.get(pk=node_id)
    return node.get_details()


@app.task(name="generatenodediff_task")
def generatenodediff_task(updated_id, original_id):
    return generate_diff(updated_id, original_id)


@app.task(name="calculate_user_storage_task")
def calculate_user_storage_task(user_id):
    try:
        user = User.objects.get(pk=user_id)
        user.set_space_used()
    except User.DoesNotExist:
        logging.error(
            "Tried to calculate user storage for user with id {} but they do not exist".format(
                user_id
            )
        )


@app.task(name="calculate_resource_size_task")
def calculate_resource_size_task(node_id, channel_id):
    node = ContentNode.objects.get(pk=node_id)
    size, _ = calculate_resource_size(node=node, force=True)
    return size


@app.task(name="sendcustomemails_task")
def sendcustomemails_task(subject, message, query):
    subject = render_to_string(
        "registration/custom_email_subject.txt", {"subject": subject}
    )
    subject = "".join(subject.splitlines())
    recipients = AdminUserFilter(data=query).qs.distinct()

    for recipient in recipients:
        text = message.format(
            current_date=time.strftime("%A, %B %d"),
            current_time=time.strftime("%H:%M %Z"),
            **recipient.__dict__,
        )
        text = render_to_string("registration/custom_email.txt", {"message": text})
        recipient.email_user(
            subject,
            text,
            settings.DEFAULT_FROM_EMAIL,
        )
