/*
 * Module registry. To add a feature to the extension:
 *   1. Create src/modules/<your-module>/module.js (copy ip-search as template).
 *   2. Import it below and add it to MODULES.
 * Order here = tab order in the popup. Users can disable modules in Options.
 *
 * Module contract (all hooks optional except id/name/popup):
 * {
 *   id, name, description,
 *   scopes: { required: ['inventory:read'], optional: ['ping:run'] },
 *   popup: () => import('./popup.js'),        // must export render(container, ctx)
 *   available(inventory) -> boolean,          // hide the tab e.g. when the key lacks a scope
 *   contextMenus: [{ id, title, contexts }],  // ids are prefixed with the module id
 *   onContextMenuClick(info, tab, bg),
 *   omniboxSuggest(text, bg) -> [{ content, description }],
 *   omniboxEnter(text, disposition, bg) -> boolean (true = handled),
 * }
 */

import ipSearch from './ip-search/module.js';
import credentials from './credentials/module.js';

export const MODULES = [ipSearch, credentials];

export function enabledModules(settings) {
  const disabled = new Set(settings?.disabledModules || []);
  return MODULES.filter((m) => !disabled.has(m.id));
}

export function findModule(id) {
  return MODULES.find((m) => m.id === id) || null;
}
