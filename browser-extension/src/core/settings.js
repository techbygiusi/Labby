/*
 * Settings live in chrome.storage.local (not sync), so the API key never
 * leaves this browser profile.
 */

const DEFAULTS = {
  baseUrl: '',
  token: '',
  disabledModules: [],
  labbyTheme: null, // { id, dark, vars } synced from the Labby web UI
};

export async function getSettings() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULTS));
  return { ...DEFAULTS, ...stored };
}

export async function saveSettings(patch) {
  const next = { ...patch };
  if (typeof next.baseUrl === 'string') next.baseUrl = normalizeBaseUrl(next.baseUrl);
  await chrome.storage.local.set(next);
  return getSettings();
}

export function normalizeBaseUrl(value) {
  let url = String(value || '').trim();
  if (!url) return '';
  if (!/^https?:\/\//i.test(url)) url = `http://${url}`;
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
  } catch {
    return '';
  }
}

/** Origin pattern for chrome.permissions, e.g. "http://192.168.1.5:8080/*". */
export function originPattern(baseUrl) {
  try {
    const u = new URL(baseUrl);
    return `${u.protocol}//${u.hostname}/*`;
  } catch {
    return null;
  }
}

export function isConfigured(settings) {
  return !!(settings.baseUrl && settings.token);
}

/**
 * Use the theme Labby itself shows (synced by the content script). Before the
 * first sync, fall back to Labby's default light theme.
 */
export function applyTheme(settings) {
  const root = document.documentElement;
  const theme = settings?.labbyTheme;
  root.dataset.theme = theme?.dark ? 'dark' : 'light';
  root.dataset.labbyTheme = theme?.id || 'light';
  [...root.style].filter((name) => name.startsWith('--')).forEach((name) => root.style.removeProperty(name));
  Object.entries(theme?.vars || {}).forEach(([name, value]) => {
    if (/^--[a-z0-9-]+$/.test(name) && !/[;{}<>]/.test(value)) root.style.setProperty(name, value);
  });
}

/** Re-apply when Labby's theme changes while a page is open. */
export function watchTheme() {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.labbyTheme) applyTheme({ labbyTheme: changes.labbyTheme.newValue });
  });
}
