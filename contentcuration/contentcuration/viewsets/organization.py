from django.db import transaction
from django.db.models import OuterRef
from django.db.models import Subquery
from django_filters.rest_framework import BooleanFilter
from django_filters.rest_framework import CharFilter
from django_filters.rest_framework import FilterSet
from django_filters.rest_framework import NumberFilter
from django_filters.rest_framework import UUIDFilter
from rest_framework import serializers
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from contentcuration.constants.organization_roles import ORGANIZATION_ADMIN
from contentcuration.constants.organization_roles import ORGANIZATION_ROLE_STATUS_ACTIVE
from contentcuration.constants.organization_roles import (
    organization_role_status_choices,
)
from contentcuration.constants.organization_roles import ORGANIZATION_VIEWER
from contentcuration.models import Channel
from contentcuration.models import File
from contentcuration.models import filter_storage_billable_files
from contentcuration.models import Organization
from contentcuration.models import OrganizationRole
from contentcuration.utils.pagination import ValuesViewsetPageNumberPagination
from contentcuration.viewsets.base import BulkListSerializer
from contentcuration.viewsets.base import BulkModelSerializer
from contentcuration.viewsets.base import RESTCreateModelMixin
from contentcuration.viewsets.base import RESTDestroyModelMixin
from contentcuration.viewsets.base import RESTUpdateModelMixin
from contentcuration.viewsets.base import ValuesViewset
from contentcuration.viewsets.common import SQSum
from contentcuration.viewsets.common import UserFilteredPrimaryKeyRelatedField


class OrganizationSerializer(BulkModelSerializer):
    """
    Write serializer for organizations.

    Read operations are handled by OrganizationViewSet.values, following the
    ValuesViewset pattern used elsewhere in Studio.
    """

    class Meta:
        model = Organization
        fields = (
            "id",
            "name",
            "description",
            "thumbnail",
            "thumbnail_encoding",
            "public",
        )
        list_serializer_class = BulkListSerializer


class OrganizationMemberSerializer(BulkModelSerializer):
    """
    Write serializer for OrganizationRole membership records.

    Organization and user are writable when creating a membership. They are
    immutable once the membership exists; admins may update role, description,
    or status. Read operations are handled by the viewset values map.
    """

    organization = UserFilteredPrimaryKeyRelatedField(
        queryset=Organization.objects.all(),
    )
    status = serializers.ChoiceField(
        choices=organization_role_status_choices,
        required=False,
    )

    class Meta:
        model = OrganizationRole
        fields = (
            "id",
            "organization",
            "user",
            "role",
            "description",
            "status",
        )
        list_serializer_class = BulkListSerializer

    def get_fields(self):
        fields = super(OrganizationMemberSerializer, self).get_fields()

        # Organization and user are writable on create, but immutable on update.
        # Marking them read-only before validation prevents an attempted
        # reassignment from failing related-field permission validation.
        if self.instance is not None:
            fields["organization"].read_only = True
            fields["user"].read_only = True

        return fields

    def update(self, instance, validated_data):
        validated_data.pop("organization", None)
        validated_data.pop("user", None)
        if all(
            getattr(instance, attr) == value for attr, value in validated_data.items()
        ):
            return instance
        return super(OrganizationMemberSerializer, self).update(
            instance, validated_data
        )


class OrganizationFilter(FilterSet):
    name = CharFilter(field_name="name", lookup_expr="icontains")
    member = BooleanFilter(method="filter_member")

    class Meta:
        model = Organization
        fields = ("name", "public")

    def filter_member(self, queryset, name, value):
        if not value:
            return queryset
        return queryset.filter(
            user_roles__user=self.request.user,
            user_roles__status=ORGANIZATION_ROLE_STATUS_ACTIVE,
        ).distinct()


class OrganizationMemberFilter(FilterSet):
    organization = UUIDFilter(field_name="organization_id")
    user = NumberFilter(field_name="user_id")

    class Meta:
        model = OrganizationRole
        fields = ("organization", "user", "role", "status")


class OrganizationPagination(ValuesViewsetPageNumberPagination):
    page_size = 20
    page_size_query_param = "page_size"
    max_page_size = 100


class OrganizationViewSet(
    ValuesViewset,
    RESTCreateModelMixin,
    RESTUpdateModelMixin,
    RESTDestroyModelMixin,
):
    """
    Organization CRUD API.

    Active organization admins may update or delete an organization. Any
    authenticated user may create an organization and becomes its first active
    administrator. Site administrators may manage every organization.
    """

    queryset = Organization.objects.all()
    serializer_class = OrganizationSerializer
    permission_classes = [IsAuthenticated]
    filterset_class = OrganizationFilter
    pagination_class = OrganizationPagination
    ordering_fields = ("name", "created_at", "updated_at")
    ordering = "name"

    values = (
        "id",
        "name",
        "description",
        "thumbnail",
        "thumbnail_encoding",
        "public",
        "created_at",
        "updated_at",
        "role",
    )

    def get_queryset(self):
        return Organization.filter_view_queryset(
            Organization.objects.all(),
            self.request.user,
        )

    def annotate_queryset(self, queryset):
        role = OrganizationRole.objects.filter(
            organization=OuterRef("id"),
            user=self.request.user,
            status=ORGANIZATION_ROLE_STATUS_ACTIVE,
        )
        return queryset.annotate(role=Subquery(role.values("role")[:1]))

    @action(detail=True, methods=["get"])
    def channels(self, request, pk=None):
        """
        List the organization's channels the user can view, each with its size,
        and their total size. A channel's size counts each file checksum once and,
        like user storage, leaves out files that don't count towards storage.
        """
        organization = self.get_object()
        file_sizes = (
            filter_storage_billable_files(
                File.objects.filter(contentnode__tree_id=OuterRef("main_tree__tree_id"))
            )
            .order_by("checksum")
            .distinct("checksum")
        )
        channels = (
            Channel.filter_view_queryset(Channel.objects.all(), request.user)
            .filter(organization=organization, deleted=False)
            .annotate(size=SQSum(file_sizes, field="file_size"))
            .order_by("name")
            .values("id", "name", "description", "size")
        )
        channels = [{**channel, "size": channel["size"] or 0} for channel in channels]
        return Response(
            {
                "channels": channels,
                "size": sum(channel["size"] for channel in channels),
            }
        )

    def perform_create(self, serializer, change=None):
        """Create the organization and its initial administrator atomically."""
        with transaction.atomic():
            organization = serializer.save()
            OrganizationRole.objects.create(
                organization=organization,
                user=self.request.user,
                role=ORGANIZATION_ADMIN,
                status=ORGANIZATION_ROLE_STATUS_ACTIVE,
            )

    def perform_destroy(self, instance):
        """Soft-delete an organization."""
        instance.deleted = True
        instance.save(update_fields=["deleted", "updated_at"])


class OrganizationMemberViewSet(
    ValuesViewset,
    RESTCreateModelMixin,
    RESTUpdateModelMixin,
    RESTDestroyModelMixin,
):
    """
    Organization membership and role API.

    Active organization members may read the membership list. Active organization
    admins may create, update, or remove memberships and assign roles, except that
    only site admins may remove, demote, or deactivate another active admin. Site
    admins may manage all memberships.
    """

    queryset = OrganizationRole.objects.all()
    serializer_class = OrganizationMemberSerializer
    permission_classes = [IsAuthenticated]
    filterset_class = OrganizationMemberFilter
    pagination_class = OrganizationPagination
    ordering_fields = ("joined_at", "updated_at", "role", "status")
    ordering = "-joined_at"

    values = (
        "id",
        "organization_id",
        "organization__name",
        "user_id",
        "user__email",
        "user__first_name",
        "user__last_name",
        "role",
        "description",
        "status",
        "joined_at",
        "updated_at",
    )

    field_map = {
        "organization": "organization_id",
        "organization_name": "organization__name",
        "user": "user_id",
        "user_email": "user__email",
        "user_first_name": "user__first_name",
        "user_last_name": "user__last_name",
    }

    def consolidate(self, items, queryset):
        """Add the display name after field mappings have been applied."""
        for item in items:
            item["user_name"] = "{} {}".format(
                item.get("user_first_name", "") or "",
                item.get("user_last_name", "") or "",
            ).strip()
        return items

    def perform_create(self, serializer, change=None):
        serializer.save()

    def _removes_active_admin(self, membership, new_role=None, new_status=None):
        if (
            membership.role != ORGANIZATION_ADMIN
            or membership.status != ORGANIZATION_ROLE_STATUS_ACTIVE
        ):
            return False

        resulting_role = new_role if new_role is not None else membership.role
        resulting_status = new_status if new_status is not None else membership.status

        return not (
            resulting_role == ORGANIZATION_ADMIN
            and resulting_status == ORGANIZATION_ROLE_STATUS_ACTIVE
        )

    def _ensure_not_last_active_admin(
        self,
        membership,
        active_admin_count,
        new_role=None,
        new_status=None,
    ):
        """Prevent an organization from being left without an active admin."""
        if (
            self._removes_active_admin(membership, new_role, new_status)
            and active_admin_count <= 1
        ):
            raise ValidationError(
                "An organization must have at least one active admin."
            )

    def _ensure_not_ending_own_membership(self, membership):
        if (
            membership.user_id == self.request.user.id
            and not self.request.user.is_admin
        ):
            raise ValidationError(
                "You cannot remove or deactivate your own organization membership."
            )

    def _ensure_may_remove_active_admin(
        self, membership, new_role=None, new_status=None
    ):
        if (
            self._removes_active_admin(membership, new_role, new_status)
            and not self.request.user.is_admin
            and membership.user_id != self.request.user.id
        ):
            raise PermissionDenied(
                "Only website administrators may remove another organization admin."
            )

    def _lock_active_admins(self, organization_id):
        """Lock active admin memberships in a deterministic order."""
        return list(
            OrganizationRole.objects.select_for_update(of=("self",))
            .filter(
                organization_id=organization_id,
                role=ORGANIZATION_ADMIN,
                status=ORGANIZATION_ROLE_STATUS_ACTIVE,
            )
            .order_by("id")
            .values_list("id", flat=True)
        )

    def perform_update(self, serializer):
        if serializer.validated_data.get("status") not in (
            None,
            ORGANIZATION_ROLE_STATUS_ACTIVE,
        ):
            self._ensure_not_ending_own_membership(serializer.instance)
        with transaction.atomic():
            active_admin_ids = self._lock_active_admins(
                serializer.instance.organization_id
            )
            membership = (
                OrganizationRole.objects.select_for_update(of=("self",))
                .select_related("organization", "user")
                .get(pk=serializer.instance.pk)
            )
            self._ensure_not_last_active_admin(
                membership,
                active_admin_count=len(active_admin_ids),
                new_role=serializer.validated_data.get("role"),
                new_status=serializer.validated_data.get("status"),
            )
            self._ensure_may_remove_active_admin(
                membership,
                new_role=serializer.validated_data.get("role"),
                new_status=serializer.validated_data.get("status"),
            )

            serializer.instance = membership
            serializer.save()

    def perform_destroy(self, instance):
        self._ensure_not_ending_own_membership(instance)
        with transaction.atomic():
            active_admin_ids = self._lock_active_admins(instance.organization_id)
            membership = (
                OrganizationRole.objects.select_for_update(of=("self",))
                .select_related("organization", "user")
                .get(pk=instance.pk)
            )
            self._ensure_not_last_active_admin(
                membership,
                active_admin_count=len(active_admin_ids),
                new_role=ORGANIZATION_VIEWER,
                new_status=membership.status,
            )
            self._ensure_may_remove_active_admin(
                membership,
                new_role=ORGANIZATION_VIEWER,
                new_status=membership.status,
            )
            membership.delete()

    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_edit_object()

        serializer = self.get_serializer(
            instance,
            data=request.data,
            partial=partial,
        )
        serializer.is_valid(raise_exception=True)

        self.perform_update(serializer)

        queryset = OrganizationRole.objects.select_related(
            "organization",
            "user",
        ).filter(pk=serializer.instance.pk)

        return Response(self.serialize(queryset)[0])
