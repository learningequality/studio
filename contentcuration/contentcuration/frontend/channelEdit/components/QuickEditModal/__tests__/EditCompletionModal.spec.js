import { render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import EditCompletionModal from '../EditCompletionModal';
import { CompletionCriteriaModels } from 'shared/constants';
import { createTranslator } from 'shared/i18n';
import { MasteryModelsNames } from 'shared/leUtils/MasteryModels';
import translator from 'shared/translator';

const { saveAction$ } = createTranslator('EditCompletionModal', EditCompletionModal.$trs);

function renderModal(kind, criteria) {
  const updateContentNode = jest.fn();
  const node = {
    id: 'node',
    kind,
    extra_fields: { options: { completion_criteria: criteria } },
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

function renderDuration(minutes) {
  return renderModal('document', {
    model: CompletionCriteriaModels.APPROX_TIME,
    threshold: minutes * 60,
  });
}

describe('EditCompletionModal', () => {
  it.each([
    [{}, 1],
    [{ mastery_model: MasteryModelsNames.M_OF_N }, 2],
  ])(
    'shows required errors when opening an incomplete exercise with %j',
    async (threshold, count) => {
      renderModal('exercise', { model: CompletionCriteriaModels.MASTERY, threshold });

      await waitFor(() =>
        expect(screen.queryAllByText(translator.$tr('fieldRequired'))).toHaveLength(count),
      );
    },
  );

  it('saves the first Long activity option as 2400 seconds', async () => {
    const user = userEvent.setup();
    const updateContentNode = renderDuration(50);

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
  ])('shows the minimum error for %i minutes on open', async (minutes, message, min) => {
    const user = userEvent.setup();
    const updateContentNode = renderDuration(minutes);
    const input = await screen.findByRole('combobox');
    expect(await screen.findByText(translator.$tr(message))).toBeInTheDocument();
    expect(input).toBeInvalid();

    await user.click(screen.getByRole('button', { name: saveAction$() }));
    expect(updateContentNode).not.toHaveBeenCalled();

    await user.click(input);
    await user.click(screen.getByRole('option', { name: String(min) }));
    expect(input).toBeValid();
    expect(screen.queryByText(translator.$tr(message))).not.toBeInTheDocument();
  });
});
