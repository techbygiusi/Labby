import { getSettings, saveSettings, normalizeBaseUrl, originPattern, applyTheme, watchTheme } from '../core/settings.js';
import { LabbyClient, clearInventoryCache } from '../core/labby-client.js';
import { MODULES } from '../modules/registry.js';
import { el } from '../ui/dom.js';
import { installLabbySelects } from '../ui/select.js';

const $ = (id) => document.getElementById(id);

async function init() {
  const settings = await getSettings();
  applyTheme(settings);
  watchTheme();
  $('base-url').value = settings.baseUrl;
  $('token').value = settings.token;
  showThemeInfo(settings.labbyTheme);
  chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c.labbyTheme) showThemeInfo(c.labbyTheme.newValue); });
  renderModules(settings);
  installLabbySelects();

  $('save').addEventListener('click', saveAndTest);
  $('version').textContent = chrome.runtime.getManifest().version;
  // Unpacked extensions re-read their files from disk on reload.
  $('reload').addEventListener('click', () => chrome.runtime.reload());
}

function showThemeInfo(theme) {
  $('theme-info').textContent = theme
    ? `Using Labby theme “${theme.name || theme.id}”. It updates whenever you change the theme in Labby.`
    : 'Not synced yet. Open your Labby instance once in this browser and the extension takes over its theme.';
}

function renderModules(settings) {
  const disabled = new Set(settings.disabledModules);
  $('modules').replaceChildren(...MODULES.map((mod) => {
    const box = el('input', {
      type: 'checkbox', className: 'lb-switch', role: 'switch', checked: !disabled.has(mod.id), 'aria-label': mod.name,
      onchange: async () => {
        const s = await getSettings();
        const set = new Set(s.disabledModules);
        if (box.checked) set.delete(mod.id); else set.add(mod.id);
        await saveSettings({ disabledModules: [...set] });
      },
    });
    const scopes = [...(mod.scopes?.required || []), ...(mod.scopes?.optional || []).map((s) => `${s} (optional)`)].join(', ');
    return el('label', { className: 'op-module' },
      el('span', {}, el('b', {}, mod.name), el('p', {}, mod.description), scopes ? el('p', {}, `Scopes: ${scopes}`) : null),
      box);
  }));
}

function setResult(text, ok) {
  $('result').textContent = text;
  $('result').className = `op-result ${ok ? 'is-ok' : 'is-err'}`;
}

async function saveAndTest() {
  const baseUrl = normalizeBaseUrl($('base-url').value);
  const token = $('token').value.trim();
  if (!baseUrl) return setResult('Please enter a valid Labby URL.', false);
  if (!token) return setResult('Please paste an Agent API key.', false);

  // Host access for exactly this Labby origin (must run inside the click).
  const pattern = originPattern(baseUrl);
  let granted = true;
  try { granted = await chrome.permissions.request({ origins: [pattern] }); } catch { granted = false; }
  if (!granted) return setResult(`Access to ${pattern} was not allowed.`, false);

  await saveSettings({ baseUrl, token });
  $('base-url').value = baseUrl;
  await clearInventoryCache();
  chrome.runtime.sendMessage({ type: 'labby-sync-theme' }).catch(() => {});
  setResult('Testing…', true);
  try {
    const inv = await new LabbyClient({ baseUrl, token }).fetchInventory();
    const networks = inv.items.filter((i) => i.type === 'network').length;
    setResult(`Connected · ${inv.items.length} resources · ${networks} networks`, true);
  } catch (err) {
    setResult(err.message, false);
  }
}

init();
