from urllib.parse import quote
from urllib.parse import urlsplit
from uuid import uuid4

import requests
from django.conf import settings
from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.test import override_settings
from django.test import RequestFactory
from django.test import SimpleTestCase

from contentcuration.dev_urls import webpack_redirect_view


@override_settings(
    DEBUG=True,
    WEBPACK_DEV_PORT=34567,
    WEBPACK_DEV_PUBLIC_HOST="studio.test",
    WEBPACK_DEV_PUBLIC_PORT=45678,
)
class WebpackRedirectViewTestCase(SimpleTestCase):
    def test_redirects_to_the_advertised_address(self):
        request = RequestFactory().get("/__open-in-editor/", {"file": "Thing.vue"})
        response = webpack_redirect_view(request)
        self.assertEqual(
            response["Location"],
            "http://studio.test:45678/__open-in-editor?file=Thing.vue",
        )


@override_settings(
    ROOT_URLCONF="contentcuration.dev_urls",
    GCS_BUCKET_NAME="content",
    ALLOWED_HOSTS=["testserver", "studio.example"],
)
class FileServerTestCase(SimpleTestCase):
    @override_settings(GCS_EMULATOR_HOST="http://gcs:4567")
    def test_emulator_redirect_uses_browser_hostname(self):
        response = self.client.get(
            "/content/storage/a/b/abc.mp3", HTTP_HOST="studio.example:8080"
        )
        self.assertEqual(response.status_code, 302)
        self.assertEqual(
            response.url,
            "http://studio.example:4567/download/storage/v1/b/content/o/storage/a/b/abc.mp3",
        )

    @override_settings(GCS_EMULATOR_HOST="http://gcs:4567", GCS_PUBLIC_PORT="45678")
    def test_emulator_redirect_uses_public_port(self):
        response = self.client.get(
            "/content/storage/a/b/abc.mp3", HTTP_HOST="studio.example:8080"
        )
        self.assertEqual(
            response.url,
            "http://studio.example:45678/download/storage/v1/b/content/o/storage/a/b/abc.mp3",
        )

    @override_settings(
        GCS_EMULATOR_HOST=None, GCS_ENDPOINT_URL="https://storage.googleapis.com"
    )
    def test_real_bucket_redirect(self):
        response = self.client.get("/content/storage/a/b/abc.mp3")
        self.assertEqual(
            response.url, "https://storage.googleapis.com/content/storage/a/b/abc.mp3"
        )


@override_settings(ROOT_URLCONF="contentcuration.dev_urls")
class FileServerEmulatorTestCase(SimpleTestCase):
    def test_redirect_serves_stored_file(self):
        name = f"storage/{uuid4().hex}/file #1.txt"
        self.addCleanup(default_storage.delete, name)
        content = b"download through file_server"
        default_storage.save(name, ContentFile(content))

        response = self.client.get(
            "/content/{}".format(quote(name)),
            HTTP_HOST="{}:8080".format(urlsplit(settings.GCS_EMULATOR_HOST).hostname),
        )
        self.assertEqual(response.status_code, 302)
        download = requests.get(response.url, timeout=5)
        download.raise_for_status()
        self.assertEqual(download.content, content)
