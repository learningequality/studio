import 'regenerator-runtime/runtime';
import * as Aphrodite from 'aphrodite';
import * as AphroditeNoImportant from 'aphrodite/no-important';
import Vue from 'vue';
import Vuetify from 'vuetify';
import VueRouter from 'vue-router';
import Vuex from 'vuex';
import KThemePlugin from 'kolibri-design-system/lib/KThemePlugin';
import '@testing-library/jest-dom';
// Polyfill structured clone for indexeddb with JSDOM
import "core-js/stable/structured-clone";
// Polyfill indexeddb
import 'fake-indexeddb/auto';
// Polyfill webstreams
import {ReadableStream, WritableStream, TransformStream, CountQueuingStrategy} from 'web-streams-polyfill';

window.ReadableStream = global.ReadableStream = ReadableStream;
window.WritableStream = global.WritableStream = WritableStream;
window.TransformStream = global.TransformStream = TransformStream;
window.CountQueuingStrategy = global.CountQueuingStrategy = CountQueuingStrategy;

// Polyfill TextEncoder
import { TextEncoder } from 'node:util';

window.TextEncoder = global.TextEncoder = TextEncoder;

import AnalyticsPlugin from 'shared/analytics/plugin';
import { setupSchema } from 'shared/data';
import * as resources from 'shared/data/resources';
import icons from 'shared/vuetify/icons';
import ActionLink from 'shared/views/ActionLink';
import { i18nSetup } from 'shared/i18n';
import { resetJestGlobal } from 'shared/utils/testing'

global.beforeEach(() => {
  return new Promise(resolve => {
    Aphrodite.StyleSheetTestUtils.suppressStyleInjection();
    AphroditeNoImportant.StyleSheetTestUtils.suppressStyleInjection();
    return process.nextTick(resolve);
  });
});

global.afterEach(() => {
  return new Promise(resolve => {
    Aphrodite.StyleSheetTestUtils.clearBufferAndResumeStyleInjection();
    AphroditeNoImportant.StyleSheetTestUtils.clearBufferAndResumeStyleInjection();
    return process.nextTick(resolve);
  });
});

window.storageBaseUrl = '/content/storage/';

// jsdom counts the page as focused only while an element is, where a browser counts the
// window's focus. Tests run in a focused window; one about the window losing focus mocks this.
document.hasFocus = () => true;

Vue.use(VueRouter);
Vue.use(Vuex);
Vue.use(Vuetify, {
  icons: icons(),
});
// Register kolibri-design-system plugin
Vue.use(KThemePlugin);
Vue.use(AnalyticsPlugin);

// Register global components
Vue.component('ActionLink', ActionLink);

Vue.config.silent = true;
Vue.config.devtools = false;
Vue.config.productionTip = false;

const csrf = global.document.createElement('input');
csrf.name = 'csrfmiddlewaretoken';
csrf.value = 'csrfmiddlewaretoken';
global.document.body.append(csrf);
global.document.body.setAttribute('data-app', true);
global.window.Urls = new Proxy(
  {},
  {
    get(obj, prop) {
      return () => prop;
    },
  }
);

Object.values(resources).forEach(resource => {
  if (resource.fetchCollection) {
    resource.fetchCollection = () => Promise.resolve([]);
  }
  if (resource.fetchModel) {
    resource.fetchModel = () => Promise.resolve({});
  }
});

jest.setTimeout(10000); // 10 sec

Object.defineProperty(window, 'scrollTo', { value: () => {}, writable: true });


resetJestGlobal();

setupSchema();

// Use of setImmediate by fake-indexeddb makes tests fail with inactive or premature transaction
// commit errors. This has something to do with microtasks, but since our code works correctly
// in the browser, this seems specific to node.js and how fake-indexeddb works.
global.setImmediate = global.setImmediate || ((fn, ...args) => global.setTimeout(fn, 0, ...args));

module.exports = async function () {
  await i18nSetup(true);
};
