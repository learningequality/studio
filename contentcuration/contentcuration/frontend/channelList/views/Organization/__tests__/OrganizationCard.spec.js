import { render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { createLocalVue } from '@vue/test-utils';
import VueRouter from 'vue-router';
import OrganizationCard from '../OrganizationCard.vue';
import { RouteNames } from '../../../constants';
import { organizationsStrings } from 'shared/strings/organizationsStrings';
import { communityChannelsStrings } from 'shared/strings/communityChannelsStrings';

const localVue = createLocalVue();
localVue.use(VueRouter);

const baseProps = () => ({
  organization: {
    id: 'org-1',
    name: 'Acme',
    description: 'A learning organization',
    role: 'admin',
  },
  headingLevel: 2,
});

describe('OrganizationCard', () => {
  it('navigates to the organization edit page from the options menu', async () => {
    const router = new VueRouter({
      routes: [
        {
          name: RouteNames.ORGANIZATION_EDIT,
          path: '/organization/:organizationId/:tab',
          component: { template: '<div>Edit</div>' },
        },
      ],
    });
    render(OrganizationCard, { localVue, router, props: baseProps() });

    const user = userEvent.setup();
    await user.click(
      screen.getByRole('button', { name: organizationsStrings.moreOptions$({ name: 'Acme' }) }),
    );
    await user.click(screen.getByText(organizationsStrings.editOrganization$()));

    expect(router.currentRoute.name).toBe(RouteNames.ORGANIZATION_EDIT);
    expect(router.currentRoute.params).toMatchObject({ organizationId: 'org-1', tab: 'details' });
  });

  it.each([
    ['admin', () => communityChannelsStrings.adminLabel$()],
    ['editor', () => communityChannelsStrings.editorLabel$()],
    ['viewer', () => organizationsStrings.viewerRole$()],
  ])('shows the role label for the %s role', (role, label) => {
    const props = baseProps();
    props.organization.role = role;
    render(OrganizationCard, { localVue, router: new VueRouter(), props });

    expect(screen.getByTestId('organization-role')).toHaveTextContent(label());
  });
});
