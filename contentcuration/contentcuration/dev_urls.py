from django.conf import settings
from django.contrib import admin
from django.http.response import HttpResponseRedirect
from django.urls import include
from django.urls import path
from django.urls import re_path
from drf_yasg import openapi
from drf_yasg.views import get_schema_view
from rest_framework import permissions

from .urls import urlpatterns
from .utils.files import browser_emulator_url
from .utils.files import emulator_download_url


def webpack_redirect_view(request):
    return HttpResponseRedirect(
        f"http://{settings.WEBPACK_DEV_PUBLIC_HOST}:{settings.WEBPACK_DEV_PUBLIC_PORT}"
        f"/__open-in-editor?{request.GET.urlencode()}"
    )


def file_server(request, storage_path):
    if settings.GCS_EMULATOR_HOST:
        url = browser_emulator_url(
            emulator_download_url(
                settings.GCS_EMULATOR_HOST, settings.GCS_BUCKET_NAME, storage_path
            ),
            request,
        )
    else:
        url = "{}/{}/{}".format(
            settings.GCS_ENDPOINT_URL.rstrip("/"),
            settings.GCS_BUCKET_NAME,
            storage_path,
        )
    return HttpResponseRedirect(url)


schema_view = get_schema_view(
    openapi.Info(
        title="Kolibri Studio API",
        default_version="v0",
        description="Kolibri Studio Swagger API",
        license=openapi.License(name="MIT"),
    ),
    public=True,
    permission_classes=(permissions.AllowAny,),
)

urlpatterns = urlpatterns + [
    re_path(r"^__open-in-editor/", webpack_redirect_view),
    path("admin/", admin.site.urls),
    re_path(
        r"^swagger(?P<format>\.json|\.yaml)$",
        schema_view.without_ui(cache_timeout=0),
        name="schema-json",
    ),
    re_path(
        r"^api_explorer/$",
        schema_view.with_ui("swagger", cache_timeout=0),
        name="schema-swagger-ui",
    ),
    re_path(
        r"^redoc/$", schema_view.with_ui("redoc", cache_timeout=0), name="schema-redoc"
    ),
    re_path(r"^api-auth/", include("rest_framework.urls", namespace="rest_framework")),
    re_path(r"^content/(?P<storage_path>.+)$", file_server),
]
