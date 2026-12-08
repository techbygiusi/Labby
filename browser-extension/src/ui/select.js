/*
 * Labby select menu, ported from Labby app/prototype.js (1.0.14).
 * Native <select> stays the source of truth; pointer input opens the Labby
 * styled menu instead of the browser's native list. Keyboard use stays native.
 */

export function installLabbySelects(root = document) {
  let activeMenu = null;
  let activeSelect = null;

  function closeMenu(restoreFocus = false) {
    const previous = activeSelect;
    activeMenu?.remove();
    activeMenu = null;
    activeSelect = null;
    if (restoreFocus && previous?.isConnected) previous.focus();
  }

  root.addEventListener('pointerdown', (event) => {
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
    const menuHeight = Math.min(300, window.innerHeight * 0.45, Math.max(100, select.options.length * 44 + 12));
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
    document.body.appendChild(menu);
    activeMenu = menu;
    menu.querySelector('[aria-selected="true"]:not(:disabled)')?.focus({ preventScroll: true });
  }, true);

  root.addEventListener('keydown', (event) => {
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
  root.addEventListener('scroll', (event) => {
    if (activeMenu && !activeMenu.contains(event.target)) closeMenu();
  }, true);
}
