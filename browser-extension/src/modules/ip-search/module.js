/*
 * IP Search module: the Labby IP view in the browser toolbar, plus
 * right-click lookup of selected text and "labby <query>" in the address bar.
 */

import { collectIPs, matchesQuery, typeLabel, isIPv4 } from '../../core/ip-utils.js';

function entryUrl(entry) {
  const web = String(entry.item.webUrl || '').trim();
  if (/^https?:\/\//i.test(web)) return web;
  if (entry.port) return `http://${entry.addr}:${entry.port}`;
  return null;
}

function escapeXml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
}

export default {
  id: 'ip-search',
  name: 'IP Search',
  description: 'Search IP addresses, hostnames and ports. Shows subnets and free addresses.',
  scopes: { required: ['inventory:read'], optional: ['ping:run'] },

  popup: () => import('./popup.js'),

  contextMenus: [
    { id: 'lookup', title: 'Look up “%s” in Labby', contexts: ['selection'] },
  ],

  onContextMenuClick(info, _tab, bg) {
    const text = String(info.selectionText || '').trim().slice(0, 120);
    return bg.openPopup('ip-search', text);
  },

  async omniboxSuggest(text, bg) {
    const query = String(text || '').trim().toLowerCase();
    if (!query) return [];
    const inv = await bg.getInventory();
    if (!inv) return [{ content: 'labby-setup', description: 'Labby is not set up yet. Press Enter to open the settings.' }];
    return collectIPs(inv.items)
      .filter((e) => matchesQuery(e, query))
      .slice(0, 8)
      .map((e) => {
        const addr = e.port ? `${e.addr}:${e.port}` : e.addr;
        const url = entryUrl(e);
        return {
          content: url || addr,
          description: `<match>${escapeXml(addr)}</match> <dim>· ${escapeXml(e.item.name || '')} · ${escapeXml(typeLabel(e.item))}</dim>${url ? ' <url>open</url>' : ''}`,
        };
      });
  },

  async omniboxEnter(text, _disposition, bg) {
    if (text === 'labby-setup') { chrome.runtime.openOptionsPage(); return true; }
    if (isIPv4(text) || text.trim()) { await bg.openPopup('ip-search', text.trim()); return true; }
    return false;
  },
};
