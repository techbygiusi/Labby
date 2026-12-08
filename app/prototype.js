/* Topology Explorer: Tree view (outline) and Graph view wiring. */
(() => {
  const state = { query: '', selectedId: '', mode: 'tree' };

  const esc = (value) => String(value ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#039;');

  function allItems() {
    return Array.isArray(items) ? items : [];
  }

  function itemById(id) {
    return allItems().find((item) => String(item.id) === String(id)) || null;
  }

  function typeName(item) {
    if (!item) return 'Resource';
    if (item.type === 'hardware') return hardwareTypeLabel(item.hardwareKind || 'server');
    if (item.type === 'vm') return 'Virtual Machine';
    if (item.type === 'lxc') return 'LXC Container';
    if (item.type === 'app') return 'Application';
    if (item.type === 'network') return networkTypeSummary(item);
    return labelSingle(item.type);
  }

  function itemIp(item) {
    if (!item) return '';
    return item.type === 'app' ? (item.ipPort || item.ip || '') : (item.ip || '');
  }

  function itemSymbol(item) {
    return item?.symbol || defaultSymbol(item?.type, item?.hardwareKind);
  }

  function itemSearchText(item) {
    return [item?.name, item?.description, item?.notes, itemIp(item), typeName(item), item?.subnet, item?.gateway]
      .filter(Boolean).join(' ').toLowerCase();
  }

  function statusName(item) {
    return item?.ipStatus || item?.urlStatus || item?.status || '';
  }

  function statusDot(item) {
    const status = statusName(item);
    return `<span class="proto-status ${esc(status)}" title="${esc(status || 'No status')}"></span>`;
  }

  // ── Tree view: one calm outline that follows the physical path ──────────
  // Router → switches / access points → hosts → VMs & LXCs → apps.
  // Networks and unassigned workloads get their own short lists below.
  const treeState = { collapsed: new Set() };

  function connectionIds(item) {
    return (item?.connections || []).map(String);
  }

  function physicalParent(item, hardware) {
    const id = String(item.id);
    const linked = hardware.filter((entry) => String(entry.id) !== id
      && (connectionIds(item).includes(String(entry.id)) || connectionIds(entry).includes(id)));
    const listsMe = (entry) => connectionIds(entry).includes(id);
    const router = linked.find((entry) => entry.hardwareKind === 'router-gateway');
    const switches = linked.filter((entry) => entry.hardwareKind === 'switch');
    const kind = item.hardwareKind;
    if (kind === 'router-gateway') return null;
    if (kind === 'switch') return router || switches.find(listsMe) || null;
    if (kind === 'access-point') return switches.find(listsMe) || switches[0] || router || null;
    return switches.find(listsMe) || switches[0] || router || linked.find((entry) => entry.hardwareKind === 'access-point') || null;
  }

  function treeRank(item) {
    if (item.type === 'hardware') {
      if (item.hardwareKind === 'router-gateway') return 0;
      if (item.hardwareKind === 'switch') return 1;
      if (item.hardwareKind === 'access-point') return 2;
      return 3;
    }
    if (item.type === 'vm' || item.type === 'lxc') return 4;
    if (item.type === 'app') return 5;
    return 6;
  }

  function byRankThenName(a, b) {
    return treeRank(a) - treeRank(b) || (a.name || '').localeCompare(b.name || '', undefined, { numeric: true });
  }

  function treeModel() {
    const list = allItems();
    const ids = new Set(list.map((item) => String(item.id)));
    const parents = new Map();
    const children = new Map(list.map((item) => [String(item.id), []]));
    const wouldCycle = (child, parent) => {
      const guard = new Set();
      let current = parent;
      while (current && !guard.has(current)) {
        if (current === child) return true;
        guard.add(current);
        current = parents.get(current) || '';
      }
      return false;
    };
    const setParent = (item, parent) => {
      const id = String(item.id);
      let next = parent ? String(parent) : '';
      if (!next || !ids.has(next) || next === id || wouldCycle(id, next)) next = '';
      parents.set(id, next);
    };
    const hardware = list.filter((item) => item.type === 'hardware');
    [...hardware].sort(byRankThenName).forEach((item) => setParent(item, physicalParent(item, hardware)?.id));
    list.forEach((item) => {
      if (item.type === 'vm' || item.type === 'lxc') setParent(item, item.virtualHostedOn || item.hostedOn);
      else if (item.type === 'app') setParent(item, item.appHostedOn);
      else if (item.type !== 'hardware') parents.set(String(item.id), '');
    });
    parents.forEach((parent, id) => {
      const entry = itemById(id);
      if (parent && entry) children.get(parent)?.push(entry);
    });
    children.forEach((entries) => entries.sort(byRankThenName));
    return { parents, children };
  }

  function treeToolbarHtml() {
    return `<div class="lt-toolbar">
      <input type="search" class="lt-search" data-proto-search placeholder="Search name, IP, type or subnet..." value="${esc(state.query)}" autocomplete="off" spellcheck="false" aria-label="Search topology" />
      <div class="lt-toolbar-actions">
        <button type="button" class="proto-mini-btn" data-proto-expand>Expand all</button>
        <button type="button" class="proto-mini-btn" data-proto-collapse>Collapse all</button>
      </div>
    </div>`;
  }

  function detailsHtml(item, model) {
    const parent = itemById(model.parents.get(String(item.id)));
    const links = [];
    connectionIds(item).forEach((id) => { const entry = itemById(id); if (entry) links.push(entry); });
    allItems().forEach((entry) => {
      if (connectionIds(entry).includes(String(item.id)) && !links.includes(entry) && entry !== parent) links.push(entry);
    });
    const childIds = new Set((model.children.get(String(item.id)) || []).map((entry) => String(entry.id)));
    const related = links.filter((entry) => entry !== parent && !childIds.has(String(entry.id)));
    const url = item.webUrl || '';
    const rows = [
      ['Type', typeName(item)],
      item.type === 'network' ? ['Subnet', [item.subnet, item.gateway && `GW ${item.gateway}`].filter(Boolean).join(' · ')] : ['IP', itemIp(item)],
      ['Web', url],
      ['Status', statusName(item) ? statusName(item).charAt(0).toUpperCase() + statusName(item).slice(1) : ''],
      ['OS', item.os],
      [item.type === 'hardware' ? 'Uplink' : 'Runs on', parent?.name],
      ['Description', item.description],
    ].filter(([, value]) => value);
    const linkHtml = related.length
      ? `<div class="lt-detail-row"><span>Connected</span><div class="lt-links">${related.map((entry) => `<button type="button" class="lt-link" data-lt-select="${esc(entry.id)}">${esc(entry.name || 'Unnamed')}</button>`).join('')}</div></div>`
      : '';
    return `<div class="lt-details">${rows.map(([key, value]) => `<div class="lt-detail-row"><span>${esc(key)}</span><strong>${key === 'Web' ? `<a href="${esc(value)}" target="_blank" rel="noopener">${esc(value)}</a>` : esc(value)}</strong></div>`).join('')}${linkHtml}</div>`;
  }

  function treeNodeHtml(item, model, visible, matches, trail = new Set()) {
    const id = String(item.id);
    if (trail.has(id) || (visible && !visible.has(id))) return '';
    const nextTrail = new Set(trail).add(id);
    const kids = (model.children.get(id) || []).filter((entry) => !visible || visible.has(String(entry.id)));
    const open = visible ? true : !treeState.collapsed.has(id);
    const selected = state.selectedId === id;
    const meta = item.type === 'network'
      ? [item.subnet, item.vlanId && `VLAN ${item.vlanId}`].filter(Boolean).join(' · ')
      : item.type === 'app'
        ? (String(item.webUrl || '').replace(/^[a-z]+:\/\//i, '').replace(/\/$/, '') || itemIp(item))
        : itemIp(item);
    const toggle = kids.length
      ? `<button type="button" class="lt-toggle" data-lt-toggle="${esc(id)}" aria-expanded="${open}" aria-label="${open ? 'Collapse' : 'Expand'} ${esc(item.name || '')}"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M4 2.5 7.5 6 4 9.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`
      : '<span class="lt-toggle-spacer"></span>';
    const childHtml = kids.length && open
      ? `<ul class="lt-children" role="group">${kids.map((entry) => treeNodeHtml(entry, model, visible, matches, nextTrail)).join('')}</ul>`
      : '';
    return `<li class="lt-node" role="treeitem" aria-expanded="${kids.length ? open : ''}" aria-selected="${selected}">
      <div class="lt-row${selected ? ' is-selected' : ''}${matches && matches.has(id) ? ' is-match' : ''}" data-lt-row="${esc(id)}">
        ${toggle}
        <span class="lt-icon" aria-hidden="true">${esc(itemSymbol(item))}</span>
        <span class="lt-main"><strong class="lt-name">${esc(item.name || 'Unnamed')}</strong><span class="lt-type">${esc(typeName(item))}</span></span>
        <span class="lt-meta">${esc(meta)}</span>
        ${kids.length && !open ? `<span class="lt-count" title="${kids.length} hidden">${kids.length}</span>` : ''}
        ${item.type === 'network' ? '<span class="proto-status"></span>' : statusDot(item)}
      </div>
      ${selected ? detailsHtml(item, model) : ''}
      ${childHtml}
    </li>`;
  }

  function renderTree(root, model) {
    const list = allItems();
    const query = state.query.trim().toLowerCase();
    let visible = null;
    let matches = null;
    if (query) {
      visible = new Set();
      matches = new Set();
      list.filter((item) => itemSearchText(item).includes(query)).forEach((item) => {
        let id = String(item.id);
        matches.add(id);
        visible.add(id);
        const guard = new Set();
        while (model.parents.get(id) && !guard.has(id)) {
          guard.add(id);
          id = model.parents.get(id);
          visible.add(id);
        }
      });
    }
    const roots = list.filter((item) => !model.parents.get(String(item.id)) && (!visible || visible.has(String(item.id))));
    const sections = [
      { title: 'Infrastructure', entries: roots.filter((item) => item.type === 'hardware') },
      { title: 'Networks', entries: roots.filter((item) => item.type === 'network') },
      { title: 'Not assigned', entries: roots.filter((item) => item.type !== 'hardware' && item.type !== 'network') },
    ].filter((section) => section.entries.length);
    const summary = query
      ? `<p class="lt-summary">${matches.size} ${matches.size === 1 ? 'match' : 'matches'}</p>`
      : '';
    root.querySelector('.lt-body').innerHTML = summary + (sections.length
      ? sections.map((section) => `<section class="lt-section"><h3 class="lt-section-title">${section.title}<span>${section.entries.length}</span></h3><ul class="lt-tree" role="tree">${section.entries.sort(byRankThenName).map((item) => treeNodeHtml(item, model, visible, matches)).join('')}</ul></section>`).join('')
      : `<p class="lt-empty">${query ? 'No resources match this search.' : 'No resources yet.'}</p>`);
  }

  function bindTree(root, model) {
    const search = root.querySelector('[data-proto-search]');
    search?.addEventListener('input', () => {
      state.query = search.value;
      renderTree(root, model);
    });
    root.querySelector('[data-proto-expand]')?.addEventListener('click', () => {
      treeState.collapsed.clear();
      renderTree(root, model);
    });
    root.querySelector('[data-proto-collapse]')?.addEventListener('click', () => {
      model.children.forEach((entries, id) => { if (entries.length) treeState.collapsed.add(id); });
      renderTree(root, model);
    });
    root.querySelector('.lt-body').addEventListener('click', (event) => {
      if (event.target.closest('a')) return;
      const toggle = event.target.closest('[data-lt-toggle]');
      if (toggle) {
        const id = toggle.dataset.ltToggle;
        if (treeState.collapsed.has(id)) treeState.collapsed.delete(id); else treeState.collapsed.add(id);
        renderTree(root, model);
        root.querySelector(`[data-lt-toggle="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
        return;
      }
      const jump = event.target.closest('[data-lt-select]');
      const row = event.target.closest('[data-lt-row]');
      const id = jump ? jump.dataset.ltSelect : row?.dataset.ltRow;
      if (!id) return;
      state.selectedId = state.selectedId === id && !jump ? '' : id;
      if (jump) {
        // Make sure the target row is visible.
        let parent = model.parents.get(id);
        const guard = new Set();
        while (parent && !guard.has(parent)) { guard.add(parent); treeState.collapsed.delete(parent); parent = model.parents.get(parent); }
      }
      renderTree(root, model);
      const target = root.querySelector(`[data-lt-row="${CSS.escape(id)}"]`);
      if (jump) target?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  }

  function bindGraphControls(root) {
    root.querySelector('[data-proto-clear]')?.addEventListener('click', () => {
      state.selectedId = '';
      const container = root.closest('#tree-content, #mobile-tree-content') || treeContent;
      renderInto(container, state.mode);
    });
  }

  function renderInto(container, mode) {
    if (!container) return;
    state.mode = mode;
    container.classList.toggle('graph-mode', mode === 'graph');
    if (mode === 'graph') {
      container.innerHTML = `<div class="tree-shell"><div class="proto-view proto-view-native-graph"><main class="proto-native-graph"><button class="proto-mini-btn proto-graph-reset" type="button" data-proto-clear title="Reset map" aria-label="Reset map"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><path d="M20 4v5h-5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button></main></div></div>`;
      const root = container.querySelector('.proto-view');
      root.querySelector('.proto-native-graph').appendChild(buildGraphView());
      bindGraphControls(root);
      return;
    }
    const model = treeModel();
    container.innerHTML = `<div class="tree-shell"><div class="proto-view lt-view">${treeToolbarHtml()}<div class="lt-body"></div></div></div>`;
    const root = container.querySelector('.proto-view');
    renderTree(root, model);
    bindTree(root, model);
  }

  function renderPrototypeView() {
    renderInto(treeContent, treeViewMode === 'graph' ? 'graph' : 'tree');
  }

  renderTreeView = renderPrototypeView;

  if (typeof renderMobileTree === 'function') {
    renderMobileTree = function renderMobilePrototype() {
      const container = document.getElementById('mobile-tree-content');
      const graphMode = treeViewMode === 'graph';
      document.getElementById('mobile-tree-mode-tree')?.classList.toggle('active', !graphMode);
      document.getElementById('mobile-tree-mode-graph')?.classList.toggle('active', graphMode);
      renderInto(container, graphMode ? 'graph' : 'tree');
    };
  }

  const mobileGraphButton = document.getElementById('mobile-tree-mode-graph');
  const mobileTreeButton = document.getElementById('mobile-tree-mode-tree');
  mobileGraphButton?.addEventListener('click', (event) => {
    event.stopImmediatePropagation();
    treeViewMode = 'graph';
    mobileTreeButton?.classList.remove('active');
    mobileGraphButton.classList.add('active');
    renderMobileTree();
  }, { capture: true });
  mobileTreeButton?.addEventListener('click', (event) => {
    event.stopImmediatePropagation();
    treeViewMode = 'tree';
    mobileTreeButton.classList.add('active');
    mobileGraphButton?.classList.remove('active');
    renderMobileTree();
  }, { capture: true });
})();

// Keep native selects as the source of truth while presenting their options in
// the same Labby menu on pointer and touch input. Keyboard use stays native.
(() => {
  let activeMenu = null;
  let activeSelect = null;
  function closeMenu(restoreFocus = false) {
    const previous = activeSelect;
    activeMenu?.remove();
    activeMenu = null;
    activeSelect = null;
    if (restoreFocus && previous?.isConnected) previous.focus();
  }
  document.addEventListener('pointerdown', (event) => {
    const select = event.target.closest('select');
    if (!select || select.multiple || select.size > 1 || select.disabled) {
      if (activeMenu && !activeMenu.contains(event.target)) closeMenu();
      return;
    }
    event.preventDefault();
    if (activeSelect === select) { closeMenu(true); return; }
    closeMenu();
    activeSelect = select;
    const menu = document.createElement('div');
    menu.className = 'labby-select-menu';
    menu.setAttribute('role', 'listbox');
    const rect = select.getBoundingClientRect();
    const availableBelow = window.innerHeight - rect.bottom;
    const menuHeight = Math.min(300, window.innerHeight * .45, Math.max(100, select.options.length * 40 + 12));
    menu.style.left = `${Math.max(4, rect.left)}px`;
    menu.style.width = `${Math.min(rect.width, window.innerWidth - 8)}px`;
    menu.style.top = `${Math.max(4, availableBelow >= menuHeight ? rect.bottom + 4 : rect.top - menuHeight - 4)}px`;
    menu.style.maxHeight = `${menuHeight}px`;
    [...select.options].forEach((option, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = option.textContent;
      button.disabled = option.disabled || option.parentElement?.disabled;
      button.setAttribute('role', 'option');
      button.setAttribute('aria-selected', String(option.selected));
      button.addEventListener('click', () => {
        const changed = select.selectedIndex !== index;
        select.selectedIndex = index;
        closeMenu(true);
        if (changed) {
          select.dispatchEvent(new Event('input', { bubbles: true }));
          select.dispatchEvent(new Event('change', { bubbles: true }));
        }
      });
      menu.appendChild(button);
    });
    (select.closest('dialog[open]') || document.body).appendChild(menu);
    activeMenu = menu;
    menu.querySelector('[aria-selected="true"]:not(:disabled)')?.focus({ preventScroll: true });
  }, true);
  document.addEventListener('keydown', (event) => {
    if (!activeMenu) return;
    if (event.key === 'Escape') { event.preventDefault(); closeMenu(true); return; }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const options = [...activeMenu.querySelectorAll('button:not(:disabled)')];
      const index = options.indexOf(document.activeElement);
      options[(index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length]?.focus();
    }
  });
  window.addEventListener('resize', () => closeMenu());
  document.addEventListener('scroll', (event) => {
    if (activeMenu && !activeMenu.contains(event.target)) closeMenu();
  }, true);
})();
