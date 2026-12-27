import { render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import EditCompletionModal from '../EditCompletionModal';
import { CompletionCriteriaModels } from 'shared/constants';
import { createTranslator } from 'shared/i18n';
import translator from 'shared/translator';

const { saveAction$ } = createTranslator('EditCompletionModal', EditCompletionModal.$trs);

function renderModal(minutes) {
  const updateContentNode = jest.fn();
  const node = {
    id: 'node',
    kind: 'document',
    extra_fields: {
      options: {
        completion_criteria: {
          model: CompletionCriteriaModels.APPROX_TIME,
          threshold: minutes * 60,
        },
      },
    },
  };
  render(EditCompletionModal, {
    props: { nodeId: node.id },
    routes: [],
    store: {
      getters: { hasFeatureEnabled: () => () => false },
      modules: {
        contentNode: {
          namespaced: true,
          getters: { getContentNode: () => () => node },
          actions: { updateContentNode },
        },
        file: {
          namespaced: true,
          getters: { getContentNodeFiles: () => () => [] },
        },
      },
    },
  });
  return updateContentNode;
}

describe('EditCompletionModal', () => {
  it('saves the first Long activity option as 2400 seconds', async () => {
    const user = userEvent.setup();
    const updateContentNode = renderModal(50);

    await user.click(await screen.findByRole('combobox'));
    await user.click(screen.getByRole('option', { name: '40' }));
    await user.click(screen.getByRole('button', { name: saveAction$() }));

    expect(updateContentNode).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ suggested_duration: 2400 }),
    );
  });

  it.each([
    [4, 'shortActivityGteFive', 5],
    [35, 'longActivityGteForty', 40],
  ])('shows the minimum error for %i minutes only after Save', async (minutes, message, min) => {
    const user = userEvent.setup();
    const updateContentNode = renderModal(minutes);
    const input = await screen.findByRole('combobox');
    expect(input).toBeValid();

    await user.click(screen.getByRole('button', { name: saveAction$() }));

    expect(updateContentNode).not.toHaveBeenCalled();
    expect(input).toBeInvalid();
    expect(screen.getByText(translator.$tr(message))).toBeInTheDocument();

    await user.click(input);
    await user.click(screen.getByRole('option', { name: String(min) }));
    expect(input).toBeValid();
    expect(screen.queryByText(translator.$tr(message))).not.toBeInTheDocument();
  });
});
