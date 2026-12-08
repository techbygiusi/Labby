/*
 * Runs only on the configured Labby origin (registered at runtime by the
 * service worker). Reads the theme Labby currently shows, including custom
 * themes, as computed CSS variables and hands them to the extension.
 * It reads colors only; nothing else from the page is sent.
 */
(() => {
  // May be injected again into an open tab; run only once per page.
  if (window.__labbyThemeSync) { window.__labbyThemeSync(); return; }
  const VARS = ['--bg', '--bg-bottom', '--phone', '--panel', '--text', '--muted', '--line',
    '--yellow', '--blue', '--mint', '--danger', '--type-hardware', '--type-vm', '--type-lxc',
    '--type-app', '--type-network', '--shadow', '--scroll-thumb'];
  let last = '';
  // Display names as in Labby's theme picker (presetThemes, app/script.js 1.0.14)
  const PRESET_NAMES = { light: 'Light', ocean: 'Ocean', forest: 'Forest', rose: 'Rose', solar: 'Solar',
    dark: 'Dark', midnight: 'Crimson', carbon: 'Carbon', nord: 'Nord', grape: 'Matrix' };

  function themeName(id) {
    if (PRESET_NAMES[id]) return PRESET_NAMES[id];
    try {
      const custom = JSON.parse(localStorage.getItem('labby-custom-themes') || '[]');
      const hit = Array.isArray(custom) && custom.find((t) => t && t.id === id);
      if (hit?.name) return String(hit.name).slice(0, 40);
    } catch { /* ignore broken storage */ }
    return 'Custom';
  }

  function send() {
    const root = document.documentElement;
    const id = root.dataset.theme || localStorage.getItem('labby-theme') || 'light';
    if (id === '__preview') return; // theme editor preview, not a saved choice
    const css = getComputedStyle(root);
    const vars = {};
    VARS.forEach((name) => {
      const value = css.getPropertyValue(name).trim();
      if (value && value.length < 200) vars[name] = value;
    });
    if (!vars['--panel'] || !vars['--line']) return; // not a Labby page
    const dark = css.colorScheme.includes('dark');
    const name = themeName(id);
    const payload = JSON.stringify({ id, name, dark, vars });
    if (payload === last) return;
    last = payload;
    try { chrome.runtime.sendMessage({ type: 'labby-theme', theme: { id, name, dark, vars } }); } catch { /* extension reloaded */ }
  }

  window.__labbyThemeSync = send;
  send();
  new MutationObserver(() => setTimeout(send, 50)).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style', 'class'] });
  new MutationObserver(() => setTimeout(send, 50)).observe(document.head, { childList: true, subtree: true });
})();
