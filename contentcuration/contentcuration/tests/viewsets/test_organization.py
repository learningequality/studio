"""Tests for organization and organization membership API endpoints."""
import uuid

from django.urls import reverse
from le_utils.constants import file_formats
from rest_framework import status
from rest_framework.test import APIClient

from contentcuration.constants.organization_roles import ORGANIZATION_ADMIN
from contentcuration.constants.organization_roles import ORGANIZATION_EDITOR
from contentcuration.constants.organization_roles import (
    ORGANIZATION_ROLE_STATUS_ACTIVE,
)
from contentcuration.constants.organization_roles import (
    ORGANIZATION_ROLE_STATUS_INACTIVE,
)
from contentcuration.constants.organization_roles import (
    ORGANIZATION_ROLE_STATUS_PENDING,
)
from contentcuration.constants.organization_roles import ORGANIZATION_VIEWER
from contentcuration.models import Channel
from contentcuration.models import ContentNode
from contentcuration.models import File
from contentcuration.models import Organization
from contentcuration.models import OrganizationRole
from contentcuration.tests import testdata
from contentcuration.tests.base import StudioAPITestCase
from contentcuration.tests.viewsets.base import generate_update_event
from contentcuration.tests.viewsets.base import SyncTestMixin
from contentcuration.viewsets.sync.constants import CONTENTNODE


class OrganizationAPITestCase(StudioAPITestCase):
    """Shared organization API fixtures and URL helpers."""

    def setUp(self):
        super().setUp()

        self.organization_admin = testdata.user(email="org-admin@test.com")
        self.organization_admin.first_name = "Admin"
        self.organization_admin.last_name = "User"
        self.organization_admin.save(update_fields=["first_name", "last_name"])

        self.editor_user = testdata.user(email="org-editor@test.com")
        self.viewer_user = testdata.user(email="org-viewer@test.com")
        self.other_user = testdata.user(email="org-other@test.com")
        self.inactive_user = testdata.user(email="org-inactive@test.com")

        self.organization = Organization.objects.create(
            name="Test Organization",
            description="A test organization",
            public=False,
        )

        self.admin_membership = OrganizationRole.objects.create(
            user=self.organization_admin,
            organization=self.organization,
            role=ORGANIZATION_ADMIN,
            status=ORGANIZATION_ROLE_STATUS_ACTIVE,
        )
        self.editor_membership = OrganizationRole.objects.create(
            user=self.editor_user,
            organization=self.organization,
            role=ORGANIZATION_EDITOR,
            status=ORGANIZATION_ROLE_STATUS_ACTIVE,
        )
        self.viewer_membership = OrganizationRole.objects.create(
            user=self.viewer_user,
            organization=self.organization,
            role=ORGANIZATION_VIEWER,
            status=ORGANIZATION_ROLE_STATUS_ACTIVE,
        )
        self.inactive_membership = OrganizationRole.objects.create(
            user=self.inactive_user,
            organization=self.organization,
            role=ORGANIZATION_VIEWER,
            status=ORGANIZATION_ROLE_STATUS_INACTIVE,
        )

    def _add_second_active_admin(self):
        return OrganizationRole.objects.create(
            user=testdata.user(email="second-admin@test.com"),
            organization=self.organization,
            role=ORGANIZATION_ADMIN,
            status=ORGANIZATION_ROLE_STATUS_ACTIVE,
        )

    @property
    def organization_list_url(self):
        return reverse("organization-list")

    def organization_detail_url(self, organization=None):
        organization = organization or self.organization
        return reverse("organization-detail", kwargs={"pk": organization.id})

    @property
    def membership_list_url(self):
        return reverse("organization-members-list")

    def membership_detail_url(self, membership):
        return reverse("organization-members-detail", kwargs={"pk": membership.id})

    def authenticate_as(self, user):
        self.client.force_authenticate(user)


class OrganizationListCreateTestCase(OrganizationAPITestCase):
    def test_member_can_list_private_organization(self):
        self.authenticate_as(self.organization_admin)

        response = self.client.get(self.organization_list_url)

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["count"], 1)
        self.assertEqual(response.data["results"][0]["name"], self.organization.name)

    def test_nonmember_cannot_list_private_organization(self):
        self.authenticate_as(self.other_user)

        response = self.client.get(self.organization_list_url)

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["results"], [])

    def test_authenticated_nonmember_can_list_public_organization(self):
        self.organization.public = True
        self.organization.save(update_fields=["public"])
        self.authenticate_as(self.other_user)

        response = self.client.get(self.organization_list_url)

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["count"], 1)

    def test_member_filter_excludes_public_organizations_the_user_does_not_belong_to(
        self,
    ):
        self.organization.public = True
        self.organization.save(update_fields=["public"])
        self.authenticate_as(self.other_user)

        response = self.client.get(self.organization_list_url, {"member": True})

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["results"], [])

    def test_member_filter_includes_the_users_own_organizations(self):
        self.authenticate_as(self.organization_admin)

        response = self.client.get(self.organization_list_url, {"member": True})

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["count"], 1)
        self.assertEqual(response.data["results"][0]["name"], self.organization.name)

    def test_inactive_membership_does_not_grant_organization_access(self):
        self.authenticate_as(self.inactive_user)

        response = self.client.get(self.organization_list_url)

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["results"], [])

    def test_list_can_filter_by_name(self):
        second_organization = Organization.objects.create(name="Another Group")
        OrganizationRole.objects.create(
            user=self.organization_admin,
            organization=second_organization,
            role=ORGANIZATION_ADMIN,
            status=ORGANIZATION_ROLE_STATUS_ACTIVE,
        )
        self.authenticate_as(self.organization_admin)

        response = self.client.get(self.organization_list_url, {"name": "Another"})

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["count"], 1)
        self.assertEqual(response.data["results"][0]["name"], "Another Group")

    def test_create_organization_creates_active_admin_membership(self):
        self.authenticate_as(self.other_user)
        data = {
            "name": "New Organization",
            "description": "A new organization",
            "public": False,
        }

        response = self.client.post(self.organization_list_url, data, format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        organization = Organization.objects.get(id=response.data["id"])
        membership = OrganizationRole.objects.get(
            organization=organization,
            user=self.other_user,
        )
        self.assertEqual(membership.role, ORGANIZATION_ADMIN)
        self.assertEqual(membership.status, ORGANIZATION_ROLE_STATUS_ACTIVE)

    def test_create_organization_requires_authentication(self):
        client = APIClient()

        response = client.post(
            self.organization_list_url,
            {"name": "New Organization"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_list_organizations_requires_authentication(self):
        response = APIClient().get(self.organization_list_url)

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)


class OrganizationRetrieveUpdateDeleteTestCase(OrganizationAPITestCase):
    def test_active_member_can_retrieve_private_organization(self):
        self.authenticate_as(self.viewer_user)

        response = self.client.get(self.organization_detail_url())

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["name"], self.organization.name)

    def test_nonmember_cannot_retrieve_private_organization(self):
        self.authenticate_as(self.other_user)

        response = self.client.get(self.organization_detail_url())

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_nonmember_can_retrieve_public_organization(self):
        self.organization.public = True
        self.organization.save(update_fields=["public"])
        self.authenticate_as(self.other_user)

        response = self.client.get(self.organization_detail_url())

        self.assertEqual(response.status_code, status.HTTP_200_OK)

    def test_active_admin_can_update_organization(self):
        self.authenticate_as(self.organization_admin)

        response = self.client.patch(
            self.organization_detail_url(),
            {"name": "Updated Organization"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.organization.refresh_from_db()
        self.assertEqual(self.organization.name, "Updated Organization")

    def test_editor_cannot_update_organization(self):
        self.authenticate_as(self.editor_user)

        response = self.client.patch(
            self.organization_detail_url(),
            {"name": "Updated Organization"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_viewer_cannot_update_organization(self):
        self.authenticate_as(self.viewer_user)

        response = self.client.patch(
            self.organization_detail_url(),
            {"name": "Updated Organization"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_inactive_admin_cannot_update_organization(self):
        inactive_admin = testdata.user(email="inactive-admin@test.com")
        OrganizationRole.objects.create(
            user=inactive_admin,
            organization=self.organization,
            role=ORGANIZATION_ADMIN,
            status=ORGANIZATION_ROLE_STATUS_INACTIVE,
        )
        self.authenticate_as(inactive_admin)

        response = self.client.patch(
            self.organization_detail_url(),
            {"name": "Updated Organization"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_active_admin_can_soft_delete_organization(self):
        self.authenticate_as(self.organization_admin)

        response = self.client.delete(self.organization_detail_url())

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.organization.refresh_from_db()
        self.assertTrue(self.organization.deleted)

    def test_editor_cannot_delete_organization(self):
        self.authenticate_as(self.editor_user)

        response = self.client.delete(self.organization_detail_url())

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.organization.refresh_from_db()
        self.assertFalse(self.organization.deleted)


class OrganizationMembershipListTestCase(OrganizationAPITestCase):
    def test_active_member_can_list_memberships(self):
        self.authenticate_as(self.viewer_user)

        response = self.client.get(
            self.membership_list_url,
            {"organization": str(self.organization.id)},
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["count"], 4)

    def test_nonmember_receives_empty_membership_list(self):
        self.authenticate_as(self.other_user)

        response = self.client.get(
            self.membership_list_url,
            {"organization": str(self.organization.id)},
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["results"], [])

    def test_public_organization_does_not_expose_memberships_to_nonmember(self):
        self.organization.public = True
        self.organization.save(update_fields=["public"])
        self.authenticate_as(self.other_user)

        response = self.client.get(
            self.membership_list_url,
            {"organization": str(self.organization.id)},
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["results"], [])

    def test_inactive_member_cannot_list_memberships(self):
        self.authenticate_as(self.inactive_user)

        response = self.client.get(
            self.membership_list_url,
            {"organization": str(self.organization.id)},
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["results"], [])

    def test_membership_response_includes_user_name_fields(self):
        self.authenticate_as(self.organization_admin)

        response = self.client.get(
            self.membership_list_url,
            {"user": str(self.organization_admin.id)},
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["count"], 1)
        membership = response.data["results"][0]
        self.assertEqual(membership["user_email"], self.organization_admin.email)
        self.assertEqual(membership["user_first_name"], "Admin")
        self.assertEqual(membership["user_last_name"], "User")
        self.assertEqual(membership["user_name"], "Admin User")

    def test_member_can_retrieve_membership_in_same_organization(self):
        self.authenticate_as(self.viewer_user)

        response = self.client.get(self.membership_detail_url(self.admin_membership))

        self.assertEqual(response.status_code, status.HTTP_200_OK)

    def test_nonmember_cannot_retrieve_membership(self):
        self.authenticate_as(self.other_user)

        response = self.client.get(self.membership_detail_url(self.admin_membership))

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)


class OrganizationMembershipCreationTestCase(OrganizationAPITestCase):
    def test_active_admin_can_create_membership(self):
        self.authenticate_as(self.organization_admin)
        data = {
            "organization": str(self.organization.id),
            "user": str(self.other_user.id),
            "role": ORGANIZATION_VIEWER,
            "status": ORGANIZATION_ROLE_STATUS_ACTIVE,
        }

        response = self.client.post(self.membership_list_url, data, format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        membership = OrganizationRole.objects.get(
            organization=self.organization,
            user=self.other_user,
        )
        self.assertEqual(membership.role, ORGANIZATION_VIEWER)
        self.assertEqual(membership.status, ORGANIZATION_ROLE_STATUS_ACTIVE)

    def test_editor_cannot_create_membership(self):
        self.authenticate_as(self.editor_user)
        data = {
            "organization": str(self.organization.id),
            "user": str(self.other_user.id),
            "role": ORGANIZATION_VIEWER,
            "status": ORGANIZATION_ROLE_STATUS_ACTIVE,
        }

        response = self.client.post(self.membership_list_url, data, format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(
            OrganizationRole.objects.filter(
                organization=self.organization,
                user=self.other_user,
            ).exists()
        )

    def test_nonmember_cannot_create_membership(self):
        self.authenticate_as(self.other_user)
        data = {
            "organization": str(self.organization.id),
            "user": str(self.other_user.id),
            "role": ORGANIZATION_VIEWER,
            "status": ORGANIZATION_ROLE_STATUS_ACTIVE,
        }

        response = self.client.post(self.membership_list_url, data, format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(
            OrganizationRole.objects.filter(
                organization=self.organization,
                user=self.other_user,
            ).exists()
        )

    def test_invalid_role_is_rejected_on_create(self):
        self.authenticate_as(self.organization_admin)
        data = {
            "organization": str(self.organization.id),
            "user": str(self.other_user.id),
            "role": "invalid-role",
            "status": ORGANIZATION_ROLE_STATUS_ACTIVE,
        }

        response = self.client.post(self.membership_list_url, data, format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_duplicate_membership_is_rejected(self):
        self.authenticate_as(self.organization_admin)
        data = {
            "organization": str(self.organization.id),
            "user": str(self.viewer_user.id),
            "role": ORGANIZATION_EDITOR,
            "status": ORGANIZATION_ROLE_STATUS_ACTIVE,
        }

        response = self.client.post(self.membership_list_url, data, format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(
            OrganizationRole.objects.filter(
                organization=self.organization,
                user=self.viewer_user,
            ).count(),
            1,
        )


class OrganizationMembershipUpdateTestCase(OrganizationAPITestCase):
    def test_active_admin_can_update_member_role(self):
        self.authenticate_as(self.organization_admin)

        response = self.client.patch(
            self.membership_detail_url(self.viewer_membership),
            {"role": ORGANIZATION_EDITOR},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.viewer_membership.refresh_from_db()
        self.assertEqual(self.viewer_membership.role, ORGANIZATION_EDITOR)

    def test_update_to_current_role_does_not_save(self):
        updated_at = self.viewer_membership.updated_at
        self.authenticate_as(self.organization_admin)

        response = self.client.patch(
            self.membership_detail_url(self.viewer_membership),
            {"role": ORGANIZATION_VIEWER},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.viewer_membership.refresh_from_db()
        self.assertEqual(self.viewer_membership.role, ORGANIZATION_VIEWER)
        self.assertEqual(self.viewer_membership.updated_at, updated_at)

    def test_update_to_current_role_saves_other_changed_fields(self):
        self.authenticate_as(self.organization_admin)

        response = self.client.patch(
            self.membership_detail_url(self.viewer_membership),
            {"role": ORGANIZATION_VIEWER, "description": "New"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.viewer_membership.refresh_from_db()
        self.assertEqual(self.viewer_membership.role, ORGANIZATION_VIEWER)
        self.assertEqual(self.viewer_membership.description, "New")

    def test_editor_cannot_update_membership(self):
        self.authenticate_as(self.editor_user)

        response = self.client.patch(
            self.membership_detail_url(self.viewer_membership),
            {"role": ORGANIZATION_EDITOR},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_nonmember_cannot_update_membership(self):
        self.authenticate_as(self.other_user)

        response = self.client.patch(
            self.membership_detail_url(self.viewer_membership),
            {"role": ORGANIZATION_EDITOR},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_invalid_role_is_rejected(self):
        self.authenticate_as(self.organization_admin)

        response = self.client.patch(
            self.membership_detail_url(self.viewer_membership),
            {"role": "invalid-role"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_membership_user_and_organization_cannot_be_reassigned(self):
        other_organization = Organization.objects.create(name="Other Organization")
        self.authenticate_as(self.organization_admin)

        response = self.client.patch(
            self.membership_detail_url(self.viewer_membership),
            {
                "user": str(self.other_user.id),
                "organization": str(other_organization.id),
                "description": "Updated description",
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.viewer_membership.refresh_from_db()
        self.assertEqual(self.viewer_membership.user, self.viewer_user)
        self.assertEqual(self.viewer_membership.organization, self.organization)
        self.assertEqual(self.viewer_membership.description, "Updated description")

    def test_last_active_admin_cannot_be_demoted(self):
        self.authenticate_as(self.organization_admin)

        response = self.client.patch(
            self.membership_detail_url(self.admin_membership),
            {"role": ORGANIZATION_EDITOR},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.admin_membership.refresh_from_db()
        self.assertEqual(self.admin_membership.role, ORGANIZATION_ADMIN)

    def test_last_active_admin_cannot_be_deactivated(self):
        self.other_user.is_admin = True
        self.other_user.save(update_fields=["is_admin"])
        self.authenticate_as(self.other_user)

        response = self.client.patch(
            self.membership_detail_url(self.admin_membership),
            {"status": ORGANIZATION_ROLE_STATUS_INACTIVE},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.admin_membership.refresh_from_db()
        self.assertEqual(
            self.admin_membership.status,
            ORGANIZATION_ROLE_STATUS_ACTIVE,
        )

    def test_admin_can_be_demoted_when_another_active_admin_exists(self):
        self._add_second_active_admin()
        self.authenticate_as(self.organization_admin)

        response = self.client.patch(
            self.membership_detail_url(self.admin_membership),
            {"role": ORGANIZATION_EDITOR},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.admin_membership.refresh_from_db()
        self.assertEqual(self.admin_membership.role, ORGANIZATION_EDITOR)

    def test_admin_cannot_deactivate_own_membership(self):
        self._add_second_active_admin()
        self.authenticate_as(self.organization_admin)

        response = self.client.patch(
            self.membership_detail_url(self.admin_membership),
            {"status": ORGANIZATION_ROLE_STATUS_INACTIVE},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.admin_membership.refresh_from_db()
        self.assertEqual(
            self.admin_membership.status,
            ORGANIZATION_ROLE_STATUS_ACTIVE,
        )

    def test_org_admin_cannot_demote_another_admin(self):
        second_admin_membership = self._add_second_active_admin()
        self.authenticate_as(self.organization_admin)

        response = self.client.patch(
            self.membership_detail_url(second_admin_membership),
            {"role": ORGANIZATION_VIEWER},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        second_admin_membership.refresh_from_db()
        self.assertEqual(second_admin_membership.role, ORGANIZATION_ADMIN)

    def test_org_admin_cannot_deactivate_another_admin(self):
        second_admin_membership = self._add_second_active_admin()
        self.authenticate_as(self.organization_admin)

        response = self.client.patch(
            self.membership_detail_url(second_admin_membership),
            {"status": ORGANIZATION_ROLE_STATUS_INACTIVE},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        second_admin_membership.refresh_from_db()
        self.assertEqual(
            second_admin_membership.status,
            ORGANIZATION_ROLE_STATUS_ACTIVE,
        )

    def test_org_admin_can_update_another_admins_description(self):
        second_admin_membership = self._add_second_active_admin()
        self.authenticate_as(self.organization_admin)

        response = self.client.patch(
            self.membership_detail_url(second_admin_membership),
            {"description": "Updated description"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        second_admin_membership.refresh_from_db()
        self.assertEqual(second_admin_membership.description, "Updated description")

    def test_web_admin_can_demote_an_org_admin(self):
        second_admin_membership = self._add_second_active_admin()
        self.authenticate_as(self.admin_user)

        response = self.client.patch(
            self.membership_detail_url(second_admin_membership),
            {"role": ORGANIZATION_VIEWER},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        second_admin_membership.refresh_from_db()
        self.assertEqual(second_admin_membership.role, ORGANIZATION_VIEWER)


class OrganizationMembershipDeleteTestCase(OrganizationAPITestCase):
    def test_active_admin_can_remove_nonadmin_member(self):
        self.authenticate_as(self.organization_admin)

        response = self.client.delete(
            self.membership_detail_url(self.viewer_membership)
        )

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(
            OrganizationRole.objects.filter(id=self.viewer_membership.id).exists()
        )

    def test_editor_cannot_remove_membership(self):
        self.authenticate_as(self.editor_user)

        response = self.client.delete(
            self.membership_detail_url(self.viewer_membership)
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_nonmember_cannot_remove_membership(self):
        self.authenticate_as(self.other_user)

        response = self.client.delete(
            self.membership_detail_url(self.viewer_membership)
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_last_active_admin_cannot_be_removed(self):
        self.other_user.is_admin = True
        self.other_user.save(update_fields=["is_admin"])
        self.authenticate_as(self.other_user)

        response = self.client.delete(self.membership_detail_url(self.admin_membership))

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertTrue(
            OrganizationRole.objects.filter(id=self.admin_membership.id).exists()
        )

    def test_admin_cannot_remove_own_membership(self):
        self._add_second_active_admin()
        self.authenticate_as(self.organization_admin)

        response = self.client.delete(self.membership_detail_url(self.admin_membership))

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertTrue(
            OrganizationRole.objects.filter(id=self.admin_membership.id).exists()
        )

    def test_site_admin_can_remove_own_admin_membership(self):
        self._add_second_active_admin()
        self.organization_admin.is_admin = True
        self.organization_admin.save(update_fields=["is_admin"])
        self.authenticate_as(self.organization_admin)

        response = self.client.delete(self.membership_detail_url(self.admin_membership))

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(
            OrganizationRole.objects.filter(id=self.admin_membership.id).exists()
        )

    def test_org_admin_cannot_remove_another_admin(self):
        second_admin_membership = self._add_second_active_admin()
        self.authenticate_as(self.organization_admin)

        response = self.client.delete(
            self.membership_detail_url(second_admin_membership)
        )

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertTrue(
            OrganizationRole.objects.filter(id=second_admin_membership.id).exists()
        )

    def test_web_admin_can_remove_an_org_admin(self):
        second_admin_membership = self._add_second_active_admin()
        self.authenticate_as(self.admin_user)

        response = self.client.delete(
            self.membership_detail_url(second_admin_membership)
        )

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(
            OrganizationRole.objects.filter(id=second_admin_membership.id).exists()
        )


class OrganizationChannelPermissionTestCase(SyncTestMixin, OrganizationAPITestCase):
    def setUp(self):
        super().setUp()
        self.channel = Channel.objects.create(
            name="Organization Channel",
            organization=self.organization,
            public=False,
            actor_id=self.organization_admin.id,
        )
        self.pending_user = testdata.user(email="org-pending@test.com")
        OrganizationRole.objects.create(
            user=self.pending_user,
            organization=self.organization,
            role=ORGANIZATION_EDITOR,
            status=ORGANIZATION_ROLE_STATUS_PENDING,
        )

    def _editable_channel(self, user):
        return Channel.filter_edit_queryset(
            Channel.objects.filter(pk=self.channel.pk),
            user,
        )

    def _deletable_channel(self, user):
        return Channel.filter_delete_queryset(
            Channel.objects.filter(pk=self.channel.pk),
            user,
        )

    def _viewable_channel(self, user):
        return Channel.filter_view_queryset(
            Channel.objects.filter(pk=self.channel.pk),
            user,
        )

    def test_admin_can_update_organization_channel_without_m2m_share(self):
        self.assertFalse(
            self.channel.editors.filter(pk=self.organization_admin.pk).exists()
        )

        channel = self._editable_channel(self.organization_admin).get()
        channel.name = "Admin Updated Channel"
        channel.save(actor_id=self.organization_admin.id)

        channel.refresh_from_db()
        self.assertEqual(channel.name, "Admin Updated Channel")
        self.assertTrue(self._viewable_channel(self.organization_admin).exists())

    def test_editor_can_update_organization_channel_without_m2m_share(self):
        self.assertFalse(self.channel.editors.filter(pk=self.editor_user.pk).exists())

        channel = self._editable_channel(self.editor_user).get()
        channel.name = "Editor Updated Channel"
        channel.save(actor_id=self.editor_user.id)

        channel.refresh_from_db()
        self.assertEqual(channel.name, "Editor Updated Channel")
        self.assertTrue(self._viewable_channel(self.editor_user).exists())

    def test_org_editor_cannot_delete_organization_channel(self):
        self.assertTrue(self._editable_channel(self.editor_user).exists())
        self.assertFalse(self._deletable_channel(self.editor_user).exists())

    def test_org_admin_can_delete_organization_channel(self):
        self.assertTrue(self._deletable_channel(self.organization_admin).exists())

    def test_org_editor_delete_channel_returns_forbidden(self):
        self.authenticate_as(self.editor_user)

        response = self.client.delete(
            reverse("channel-detail", kwargs={"pk": self.channel.id})
        )

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.channel.refresh_from_db()
        self.assertFalse(self.channel.deleted)

    def test_org_admin_can_delete_channel_via_api(self):
        self.authenticate_as(self.organization_admin)

        response = self.client.delete(
            reverse("channel-detail", kwargs={"pk": self.channel.id})
        )

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.channel.refresh_from_db()
        self.assertTrue(self.channel.deleted)

    def test_viewer_can_view_but_cannot_edit_organization_channel(self):
        self.assertTrue(self._viewable_channel(self.viewer_user).exists())
        self.assertFalse(self._editable_channel(self.viewer_user).exists())

    def test_nonmember_cannot_view_or_edit_organization_channel(self):
        self.assertFalse(self._viewable_channel(self.other_user).exists())
        self.assertFalse(self._editable_channel(self.other_user).exists())

    def test_pending_role_grants_no_channel_access(self):
        self.assertFalse(self._viewable_channel(self.pending_user).exists())
        self.assertFalse(self._editable_channel(self.pending_user).exists())

    def test_org_role_channel_content_permissions(self):
        node = self.channel.main_tree
        self.assertTrue(
            ContentNode.filter_edit_queryset(
                ContentNode.objects.filter(pk=node.pk), self.editor_user
            ).exists()
        )
        self.assertFalse(
            ContentNode.filter_edit_queryset(
                ContentNode.objects.filter(pk=node.pk), self.viewer_user
            ).exists()
        )
        self.assertTrue(
            ContentNode.filter_view_queryset(
                ContentNode.objects.filter(pk=node.pk), self.viewer_user
            ).exists()
        )

    def test_channel_detail_reports_edit_view_by_org_role(self):
        detail_url = reverse("channel-detail", kwargs={"pk": self.channel.id})

        self.authenticate_as(self.editor_user)
        response = self.client.get(detail_url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertTrue(response.data["edit"])

        self.authenticate_as(self.viewer_user)
        response = self.client.get(detail_url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertFalse(response.data["edit"])
        self.assertTrue(response.data["view"])

    def test_org_editor_channel_list_filters(self):
        self.authenticate_as(self.editor_user)

        response = self.client.get(reverse("channel-list"), {"view": True})
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertNotIn(
            str(self.channel.id), [result["id"] for result in response.data]
        )

        response = self.client.get(reverse("channel-list"), {"edit": True})
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIn(str(self.channel.id), [result["id"] for result in response.data])

    def test_org_editor_can_edit_channel_content_via_sync(self):
        self.authenticate_as(self.editor_user)
        node = self.channel.main_tree
        new_title = "Updated by org editor"

        response = self.sync_changes(
            [
                generate_update_event(
                    node.id,
                    CONTENTNODE,
                    {"title": new_title},
                    channel_id=self.channel.id,
                )
            ]
        )

        self.assertEqual(response.status_code, 200, response.content)
        node.refresh_from_db()
        self.assertEqual(node.title, new_title)


class OrganizationPaginationTestCase(OrganizationAPITestCase):
    def test_organization_list_is_paginated(self):
        for index in range(25):
            organization = Organization.objects.create(name="Org {}".format(index))
            OrganizationRole.objects.create(
                user=self.organization_admin,
                organization=organization,
                role=ORGANIZATION_ADMIN,
                status=ORGANIZATION_ROLE_STATUS_ACTIVE,
            )
        self.authenticate_as(self.organization_admin)

        response = self.client.get(self.organization_list_url)

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["count"], 26)
        self.assertEqual(len(response.data["results"]), 20)

    def test_membership_list_is_paginated(self):
        for index in range(25):
            user = testdata.user(email="member{}@test.com".format(index))
            OrganizationRole.objects.create(
                user=user,
                organization=self.organization,
                role=ORGANIZATION_VIEWER,
                status=ORGANIZATION_ROLE_STATUS_ACTIVE,
            )
        self.authenticate_as(self.organization_admin)

        response = self.client.get(
            self.membership_list_url,
            {"organization": str(self.organization.id)},
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["count"], 29)
        self.assertEqual(len(response.data["results"]), 20)


class OrganizationChannelsTestCase(OrganizationAPITestCase):
    def setUp(self):
        super().setUp()
        self.small_channel = self._organization_channel("Alpha", size=10)
        self.large_channel = self._organization_channel("Beta", size=560)

    def _organization_channel(self, name, size, **kwargs):
        channel = testdata.channel(name=name)
        channel.organization = kwargs.pop("organization", self.organization)
        for field, value in kwargs.items():
            setattr(channel, field, value)
        channel.save(actor_id=self.organization_admin.id)
        files = File.objects.filter(contentnode__tree_id=channel.main_tree.tree_id)
        files.update(file_size=0)
        sized_file = files.first()
        sized_file.file_size = size
        sized_file.checksum = uuid.uuid4().hex
        sized_file.save(set_by_file_on_disk=False)
        return channel

    def organization_channels_url(self, organization=None):
        organization = organization or self.organization
        return reverse("organization-channels", kwargs={"pk": organization.id})

    def test_member_gets_channel_sizes_and_total(self):
        self.authenticate_as(self.viewer_user)

        response = self.client.get(self.organization_channels_url())

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.content)
        self.assertEqual(response.data["size"], 570)
        self.assertEqual(
            [(c["id"], c["name"], c["size"]) for c in response.data["channels"]],
            [
                (self.small_channel.id, "Alpha", 10),
                (self.large_channel.id, "Beta", 560),
            ],
        )
        self.assertIn("description", response.data["channels"][0])

    def test_duplicate_checksum_in_channel_is_counted_once(self):
        sized_file = File.objects.get(
            contentnode__tree_id=self.small_channel.main_tree.tree_id, file_size=10
        )
        duplicate = File.objects.filter(
            contentnode__tree_id=self.small_channel.main_tree.tree_id, file_size=0
        ).first()
        duplicate.checksum = sized_file.checksum
        duplicate.file_size = sized_file.file_size
        duplicate.save(set_by_file_on_disk=False)
        self.authenticate_as(self.viewer_user)

        response = self.client.get(self.organization_channels_url())

        self.assertEqual(response.data["channels"][0]["size"], 10)
        self.assertEqual(response.data["size"], 570)

    def test_excludes_files_that_do_not_count_towards_storage(self):
        unsized_file = File.objects.filter(
            contentnode__tree_id=self.small_channel.main_tree.tree_id, file_size=0
        ).first()
        unsized_file.file_format_id = file_formats.PERSEUS
        unsized_file.checksum = uuid.uuid4().hex
        unsized_file.file_size = 1000
        unsized_file.save(set_by_file_on_disk=False)
        self.authenticate_as(self.viewer_user)

        response = self.client.get(self.organization_channels_url())

        self.assertEqual(response.data["channels"][0]["size"], 10)

    def test_file_shared_by_two_channels_counts_in_each(self):
        sized_file = File.objects.get(
            contentnode__tree_id=self.small_channel.main_tree.tree_id, file_size=10
        )
        File.objects.filter(
            contentnode__tree_id=self.large_channel.main_tree.tree_id, file_size=560
        ).update(checksum=sized_file.checksum)
        self.authenticate_as(self.viewer_user)

        response = self.client.get(self.organization_channels_url())

        # The total is the sum of the listed channel sizes, as in the design.
        self.assertEqual(response.data["size"], 570)

    def test_excludes_deleted_and_other_organization_channels(self):
        self._organization_channel("Deleted", size=5, deleted=True)
        self._organization_channel(
            "Elsewhere",
            size=7,
            organization=Organization.objects.create(name="Other Organization"),
        )
        self.authenticate_as(self.viewer_user)

        response = self.client.get(self.organization_channels_url())

        self.assertEqual(
            [c["name"] for c in response.data["channels"]], ["Alpha", "Beta"]
        )
        self.assertEqual(response.data["size"], 570)

    def test_channel_without_files_has_zero_size(self):
        File.objects.filter(
            contentnode__tree_id=self.large_channel.main_tree.tree_id
        ).delete()
        self.authenticate_as(self.viewer_user)

        response = self.client.get(self.organization_channels_url())

        self.assertEqual(response.data["channels"][1]["size"], 0)
        self.assertEqual(response.data["size"], 10)

    def test_nonmember_cannot_get_private_organization_channels(self):
        self.authenticate_as(self.other_user)

        response = self.client.get(self.organization_channels_url())

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_nonmember_only_gets_viewable_channels_of_public_organization(self):
        self.organization.public = True
        self.organization.save()
        self.large_channel.public = True
        self.large_channel.save()
        self.authenticate_as(self.other_user)

        response = self.client.get(self.organization_channels_url())

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.content)
        self.assertEqual([c["name"] for c in response.data["channels"]], ["Beta"])
        self.assertEqual(response.data["size"], 560)

    def test_requires_authentication(self):
        response = self.client.get(self.organization_channels_url())

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
