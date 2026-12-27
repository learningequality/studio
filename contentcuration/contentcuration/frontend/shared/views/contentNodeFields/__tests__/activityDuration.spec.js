import { fireEvent, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import VueRouter from 'vue-router';
import ActivityDuration from '../CompletionOptions/ActivityDuration';
import { CompletionDropdownMap, DurationDropdownMap } from 'shared/constants';
import { createTranslator } from 'shared/i18n';
import translator from 'shared/translator';

const { minutesRequired$, optionalLabel$, notOptionalLabel$ } = createTranslator(
  'ActivityDuration',
  ActivityDuration.$trs,
);
const { SHORT_ACTIVITY, LONG_ACTIVITY, EXACT_TIME } = DurationDropdownMap;

function renderComponent(props = {}) {
  return render(ActivityDuration, { props, router: new VueRouter() });
}

async function getMinuteOptions(selectedDuration) {
  const user = userEvent.setup();
  renderComponent({ selectedDuration });
  await user.click(screen.getByRole('combobox', { name: minutesRequired$() }));
  return screen.getAllByRole('option').map(option => Number(option.textContent.trim()));
}

describe('ActivityDuration', () => {
  it('renders the minutes input', () => {
    renderComponent();
    expect(screen.getByRole('spinbutton', { name: minutesRequired$() })).toBeInTheDocument();
  });

  it('displays seconds from the parent as whole minutes', async () => {
    const { updateProps } = renderComponent({ value: 600 });
    expect(screen.getByRole('spinbutton', { name: minutesRequired$() })).toHaveValue(10);

    await updateProps({ value: 4821 });

    expect(screen.getByRole('spinbutton', { name: minutesRequired$() })).toHaveValue(80);
  });

  it('emits minutes entered in the number field as seconds', async () => {
    const user = userEvent.setup();
    const { emitted } = renderComponent();

    await user.type(screen.getByRole('spinbutton', { name: minutesRequired$() }), '40');

    expect(emitted().input.slice(-1)[0]).toEqual([2400]);
  });

  it.each([
    [SHORT_ACTIVITY, 4, 'shortActivityGteFive'],
    [LONG_ACTIVITY, 35, 'longActivityGteForty'],
  ])(
    'shows the minimum error after leaving a stored %s duration',
    async (selectedDuration, minutes, message) => {
      const user = userEvent.setup();
      renderComponent({ selectedDuration, value: minutes * 60 });
      const dropdown = screen.getByRole('combobox', { name: minutesRequired$() });

      dropdown.focus();
      expect(dropdown).toBeValid();
      await user.tab();

      await waitFor(() => expect(dropdown).toBeInvalid());
      expect(screen.getByText(translator.$tr(message))).toBeInTheDocument();
    },
  );

  it('resets validation when the activity type changes', async () => {
    const user = userEvent.setup();
    const { updateProps } = renderComponent({ selectedDuration: SHORT_ACTIVITY, value: 600 });
    const dropdown = screen.getByRole('combobox');
    await user.click(dropdown);
    await user.click(screen.getByRole('option', { name: '15' }));
    await updateProps({ value: 15 * 60 });
    await updateProps({ selectedDuration: LONG_ACTIVITY });

    expect(dropdown).toBeValid();
  });

  describe.each([
    [SHORT_ACTIVITY, 5, 30, 5],
    [LONG_ACTIVITY, 40, 120, 10],
  ])('%s minutes', (selectedDuration, min, max, step) => {
    it('keeps the dropdown and slider in sync and emits seconds', async () => {
      const user = userEvent.setup();
      const { emitted, updateProps } = renderComponent({
        selectedDuration,
        value: max * 60,
        showSlider: true,
      });
      const dropdown = screen.getByRole('combobox', { name: minutesRequired$() });
      const slider = screen.getByRole('slider');

      await user.click(dropdown);
      await user.click(screen.getByRole('option', { name: String(min) }));
      expect(emitted().input).toEqual([[min * 60]]);
      await updateProps({ value: min * 60 });
      expect(slider).toHaveValue(String(min));

      await fireEvent.input(slider, { target: { value: String(max) } });
      expect(emitted().input[1]).toEqual([max * 60]);
      await updateProps({ value: max * 60 });
      expect(dropdown).toHaveValue(String(max));
    });

    it('uses the activity increment', async () => {
      const options = await getMinuteOptions(selectedDuration);
      const increments = options.slice(1).map((value, index) => value - options[index]);

      expect(increments.length).toBeGreaterThan(0);
      expect(increments.every(increment => increment === step)).toBe(true);
    });

    it('uses the activity minimum', async () => {
      const options = await getMinuteOptions(selectedDuration);
      expect(Math.min(...options)).toBe(min);
    });

    it('uses the activity maximum', async () => {
      const options = await getMinuteOptions(selectedDuration);
      expect(Math.max(...options)).toBe(max);
    });
  });

  describe('completion hints', () => {
    it.each([SHORT_ACTIVITY, LONG_ACTIVITY])(
      'shows the optional hint for %s audio/video',
      selectedDuration => {
        renderComponent({ audioVideoUpload: true, selectedDuration });

        expect(screen.getByTestId('duration-hint')).toHaveTextContent(optionalLabel$());
      },
    );

    it('hides hints for exact time on audio/video', () => {
      renderComponent({ selectedDuration: EXACT_TIME, audioVideoUpload: true });

      expect(screen.queryByTestId('duration-hint')).not.toBeInTheDocument();
    });

    it('shows the optional hint for short activity with all content viewed', () => {
      renderComponent({
        selectedDuration: SHORT_ACTIVITY,
        selectedCompletion: CompletionDropdownMap.allContent,
      });

      expect(screen.getByTestId('duration-hint')).toHaveTextContent(optionalLabel$());
    });

    it('shows the required hint for short activity with complete duration', () => {
      renderComponent({
        selectedDuration: SHORT_ACTIVITY,
        selectedCompletion: CompletionDropdownMap.completeDuration,
      });

      expect(screen.getByTestId('duration-hint')).toHaveTextContent(notOptionalLabel$());
      expect(screen.getByTestId('duration-hint')).not.toHaveTextContent(optionalLabel$());
    });

    it('hides hints for exact time on other resources', () => {
      renderComponent({ selectedDuration: EXACT_TIME });

      expect(screen.queryByTestId('duration-hint')).not.toBeInTheDocument();
    });
  });
});
