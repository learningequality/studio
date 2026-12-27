import { mount } from '@vue/test-utils';
import flushPromises from 'flush-promises';
import useKSnackbar from 'kolibri-design-system/lib/composables/useKSnackbar';
import { factory } from '../../store';
import FullNameForm from '../Account/FullNameForm';

const store = factory();

function makeWrapper() {
  return mount(FullNameForm, {
    store,
    propsData: {
      value: true,
    },
  });
}

describe('fullNameForm', () => {
  let wrapper;

  beforeEach(() => {
    useKSnackbar().clearSnackbar();
    wrapper = makeWrapper();
  });

  describe('validation', () => {
    let onSubmit;

    beforeEach(() => {
      onSubmit = jest.spyOn(wrapper.vm, 'onSubmit');
      onSubmit.mockImplementation(() => Promise.resolve());
    });

    it('should fail if first_name is null', async () => {
      await wrapper.setData({ last_name: 'last' });
      wrapper.vm.submit();
      expect(onSubmit).not.toHaveBeenCalled();
    });

    it('should fail if first_name is a blank string', async () => {
      await wrapper.setData({ last_name: 'last', first_name: ' ' });
      wrapper.vm.submit();
      expect(onSubmit).not.toHaveBeenCalled();
    });

    it('should succeed if form is valid', async () => {
      await wrapper.setData({ first_name: 'first', last_name: 'last' });
      wrapper.vm.submit();
      expect(onSubmit).toHaveBeenCalled();
    });
  });

  it('onSubmit should call saveFullName if form is valid', async () => {
    await wrapper.setData({ first_name: 'first', last_name: 'last' });
    const saveFullName = jest.spyOn(wrapper.vm, 'saveFullName');
    saveFullName.mockImplementation(() => Promise.resolve());
    wrapper.vm.onSubmit();
    await flushPromises();
    expect(saveFullName).toHaveBeenCalled();
    expect(useKSnackbar().snackbarOptions.value.text).toBe('Changes saved');
  });
});
