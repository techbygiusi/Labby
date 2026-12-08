/*
 * Popup shell: connection state, module tabs, shared context for modules.
 * Modules render into #body via their popup.js render(container, ctx).
 */

import { getSettings, isConfigured, applyTheme, watchTheme } from '../core/settings.js';
import { LabbyClient } from '../core/labby-client.js';
import { enabledModules } from '../modules/registry.js';
import { el, toast, icon } from '../ui/dom.js';
import { installLabbySelects } from '../ui/select.js';

const PENDING_KEY = 'labby-pending-open';
const LAST_KEY = 'labby-popup-last';

const $ = (id) => document.getElementById(id);
const body = $('body');
const conn = $('conn');
const tabs = $('tabs');

const params = new URLSearchParams(location.search);
if (params.get('window')) document.body.classList.add('is-window');

let settings;
let client;
let inventory = null;
let modules = [];
let allModules = [];
let activeId = null;
let state = { query: {} };

async function init() {
  settings = await getSettings();
  applyTheme(settings);
  watchTheme();
  allModules = enabledModules(settings);
  modules = allModules;
  installLabbySelects();

  $('settings').addEventListener('click', () => chrome.runtime.openOptionsPage());
  $('open-labby').addEventListener('click', () => settings.baseUrl ? openUrl(settings.baseUrl) : chrome.runtime.openOptionsPage());
  $('refresh').addEventListener('click', () => load({ force: true }));

  // Where to start: context menu / omnibox request, URL params, or last view.
  const { [PENDING_KEY]: pending, [LAST_KEY]: last } = await chrome.storage.session.get([PENDING_KEY, LAST_KEY]);
  await chrome.storage.session.remove(PENDING_KEY);
  if (last) state = { ...state, ...last, query: { ...(last.query || {}) } };
  const fresh = pending && Date.now() - pending.at < 15000 ? pending : null;
  const wantModule = params.get('module') || fresh?.moduleId || state.moduleId;
  const wantQuery = params.get('q') ?? fresh?.query;
  activeId = allModules.some((m) => m.id === wantModule) ? wantModule : allModules[0]?.id;
  if (wantQuery !== undefined && wantQuery !== null && activeId) state.query[activeId] = wantQuery;

  if (!isConfigured(settings)) {
    conn.textContent = 'Not connected';
    $('refresh').disabled = true;
    return showState({
      title: 'Connect Labby',
      text: 'Add your Labby URL and an Agent API key with the inventory:read scope.',
      button: ['Open settings', () => chrome.runtime.openOptionsPage()],
    });
  }

  client = new LabbyClient(settings);
  conn.textContent = new URL(settings.baseUrl).host;
  renderTabs();
  await load();
}

async function load({ force = false } = {}) {
  $('refresh').disabled = true;
  if (!inventory) body.replaceChildren(el('p', { className: 'lb-empty' }, 'Loading inventory…'));
  try {
    inventory = await client.getInventory({ force });
    conn.className = 'lb-conn is-ok';
    conn.textContent = new URL(settings.baseUrl).host;
    if (force) toast('Inventory reloaded');
    // Modules can hide themselves, e.g. Credentials without credentials:read.
    modules = allModules.filter((m) => !m.available || m.available(inventory));
    if (!modules.some((m) => m.id === activeId)) activeId = modules[0]?.id;
    renderTabs();
    renderModule();
  } catch (err) {
    conn.className = 'lb-conn is-err';
    conn.textContent = `${new URL(settings.baseUrl).host} · offline`;
    const auth = err.status === 401 || err.status === 403;
    showState({
      title: auth ? 'API key rejected' : 'Labby not reachable',
      text: auth ? `${err.message} Check the key and its scopes in the settings.` : err.message,
      button: auth ? ['Open settings', () => chrome.runtime.openOptionsPage()] : ['Try again', () => load({ force: true })],
    });
  } finally {
    $('refresh').disabled = false;
  }
}

function renderTabs() {
  tabs.replaceChildren();
  if (modules.length < 2) return;
  modules.forEach((mod) => {
    tabs.append(el('button', {
      className: 'lb-tab', type: 'button', role: 'tab',
      'aria-selected': String(mod.id === activeId),
      onclick: () => { activeId = mod.id; renderTabs(); renderModule(); },
    }, mod.name));
  });
}

async function renderModule() {
  const mod = modules.find((m) => m.id === activeId);
  if (!mod) {
    return showState({ title: 'No modules enabled', text: 'Turn on a module in the settings.', button: ['Open settings', () => chrome.runtime.openOptionsPage()] });
  }
  const view = await mod.popup();
  const container = el('div', { className: `lb-module lb-module-${mod.id}` });
  body.replaceChildren(container);
  view.render(container, {
    el,
    icon,
    toast,
    client,
    settings,
    inventory,
    query: state.query[mod.id] || '',
    rememberQuery: (q) => { state.query[mod.id] = q; saveState(); },
    // label: what to show instead of the value (never echo secrets in the toast)
    copy: async (text, label) => {
      try { await navigator.clipboard.writeText(text); toast(`Copied ${label || text}`); } catch { toast('Copy failed', 'error'); }
    },
    openUrl,
  });
  state.moduleId = mod.id;
  saveState();
}

function showState({ title, text, button }) {
  body.replaceChildren(el('div', { className: 'lb-state' },
    el('img', { src: '../../icons/icon128.png', alt: '' }),
    el('h2', {}, title),
    el('p', {}, text),
    button ? el('button', { className: 'lb-btn is-yellow', type: 'button', onclick: button[1] }, button[0]) : null));
}

let saveTimer = null;
function saveState() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => chrome.storage.session.set({ [LAST_KEY]: state }), 150);
}

function openUrl(url) {
  chrome.tabs.create({ url });
  if (!document.body.classList.contains('is-window')) window.close();
}

init();
