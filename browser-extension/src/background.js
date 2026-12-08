/*
 * Service worker: wires browser entry points (context menu, omnibox) to the
 * modules. It holds no state of its own; everything lives in chrome.storage.
 */

import { getSettings, originPattern } from './core/settings.js';
import { LabbyClient } from './core/labby-client.js';
import { MODULES, enabledModules, findModule } from './modules/registry.js';

const PENDING_KEY = 'labby-pending-open';
const MENU_SEP = '::';

/** Helpers handed to module background hooks. */
const bg = {
  async getClient() {
    return LabbyClient.fromSettings();
  },
  async getInventory() {
    const client = await LabbyClient.fromSettings();
    if (!client) return null;
    return client.getInventory();
  },
  async settings() {
    return getSettings();
  },
  /** Opens the popup on a module, pre-filled with a query. */
  async openPopup(moduleId, query = '') {
    await chrome.storage.session.set({ [PENDING_KEY]: { moduleId, query, at: Date.now() } });
    try {
      await chrome.action.openPopup();
    } catch {
      const url = chrome.runtime.getURL(`src/popup/popup.html?window=1&module=${encodeURIComponent(moduleId)}&q=${encodeURIComponent(query)}`);
      await chrome.windows.create({ url, type: 'popup', width: 440, height: 640 });
    }
  },
  async openUrl(url, disposition = 'newForegroundTab') {
    if (disposition === 'currentTab') {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab) return chrome.tabs.update(tab.id, { url });
    }
    return chrome.tabs.create({ url, active: disposition !== 'newBackgroundTab' });
  },
};

// ── Theme sync: content script on the Labby origin reports its theme ────────
const THEME_SCRIPT_ID = 'labby-theme-sync';

// Several triggers (install, URL change, Save & test) can fire at once, so
// registrations run one after another instead of racing each other.
let themeSyncQueue = Promise.resolve();
export function registerThemeSync() {
  themeSyncQueue = themeSyncQueue.then(doRegisterThemeSync).catch((err) => console.warn('Labby theme sync:', err));
  return themeSyncQueue;
}

async function doRegisterThemeSync() {
  const { baseUrl } = await getSettings();
  const pattern = baseUrl && originPattern(baseUrl);
  const allowed = !!pattern && (await chrome.permissions.contains({ origins: [pattern] }));
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [THEME_SCRIPT_ID] });
  if (!allowed) {
    if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: [THEME_SCRIPT_ID] });
    return;
  }
  const script = { id: THEME_SCRIPT_ID, matches: [pattern], js: ['src/content/labby-theme.js'], runAt: 'document_idle', persistAcrossSessions: true };
  if (existing.length) await chrome.scripting.updateContentScripts([script]);
  else await chrome.scripting.registerContentScripts([script]);
  // Pick up the theme right away from Labby tabs that are already open.
  const tabs = await chrome.tabs.query({ url: pattern });
  for (const tab of tabs) {
    if (!sameLabby(tab.url, baseUrl)) continue;
    chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['src/content/labby-theme.js'] }).catch(() => {});
  }
}

function sameLabby(url, baseUrl) {
  try { return new URL(url).origin === new URL(baseUrl).origin; } catch { return false; }
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type === 'labby-sync-theme') { registerThemeSync(); return; }
  if (msg?.type !== 'labby-theme' || !sender.url) return;
  getSettings().then(({ baseUrl }) => {
    // Only accept themes from the configured Labby, same origin incl. port.
    if (!sameLabby(sender.url, baseUrl)) return;
    const t = msg.theme || {};
    const vars = {};
    Object.entries(t.vars || {}).forEach(([k, v]) => {
      if (/^--[a-z0-9-]+$/.test(k) && typeof v === 'string' && v.length < 200 && !/[;{}<>]/.test(v)) vars[k] = v;
    });
    chrome.storage.local.set({ labbyTheme: { id: String(t.id || 'light').slice(0, 64), name: String(t.name || '').slice(0, 40), dark: !!t.dark, vars, syncedAt: Date.now() } });
  });
});

let menuQueue = Promise.resolve();
function rebuildContextMenus() {
  menuQueue = menuQueue.then(doRebuildContextMenus).catch((err) => console.warn('Labby menus:', err));
  return menuQueue;
}

async function doRebuildContextMenus() {
  await chrome.contextMenus.removeAll();
  const settings = await getSettings();
  for (const mod of enabledModules(settings)) {
    for (const menu of mod.contextMenus || []) {
      chrome.contextMenus.create({
        id: `${mod.id}${MENU_SEP}${menu.id}`,
        title: menu.title,
        contexts: menu.contexts || ['selection'],
      });
    }
  }
}

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await rebuildContextMenus();
  await registerThemeSync();
  if (reason === 'install') chrome.runtime.openOptionsPage();
});
chrome.runtime.onStartup.addListener(() => { rebuildContextMenus(); registerThemeSync(); });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.disabledModules) rebuildContextMenus();
  if (area === 'local' && changes.baseUrl) registerThemeSync();
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const [moduleId] = String(info.menuItemId).split(MENU_SEP);
  const mod = findModule(moduleId);
  if (mod?.onContextMenuClick) mod.onContextMenuClick(info, tab, bg);
});

// ── Omnibox: type "labby" + space in the address bar ────────────────────────
chrome.omnibox.setDefaultSuggestion({ description: 'Search Labby for <match>%s</match>' });

chrome.omnibox.onInputChanged.addListener(async (text, suggest) => {
  const settings = await getSettings();
  const all = [];
  for (const mod of enabledModules(settings)) {
    if (!mod.omniboxSuggest) continue;
    try { all.push(...(await mod.omniboxSuggest(text, bg))); } catch { /* module failure must not break others */ }
  }
  suggest(all.slice(0, 8));
});

chrome.omnibox.onInputEntered.addListener(async (text, disposition) => {
  if (/^https?:\/\//i.test(text)) return bg.openUrl(text, disposition);
  const settings = await getSettings();
  for (const mod of enabledModules(settings)) {
    if (mod.omniboxEnter && (await mod.omniboxEnter(text, disposition, bg))) return;
  }
  const first = enabledModules(settings)[0] || MODULES[0];
  return bg.openPopup(first.id, text);
});
