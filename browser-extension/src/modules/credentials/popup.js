/*
 * Credentials popup view. Secrets are loaded fresh from Labby each time the
 * view opens, held only in this popup's memory and never written to storage.
 */

import { typeLabel, resourceNetworkPorts } from '../../core/ip-utils.js';
import { SECRET_FIELDS } from '../../core/labby-client.js';

const CRED_TYPES = ['hardware', 'vm', 'lxc', 'app'];
const EXCLUDED_TEXT = {
  'missing-scope': 'This API key may not read credentials (scope credentials:read).',
  'untrusted-source': 'Labby only shows credentials in a trusted network (LABBY_TRUSTED_NETWORKS) or through Cloudflare Access.',
};
let writeDenied = false;

/** Values that may be missing plus has* flags that say what is stored. */
export function normalizeCredentials(value) {
  if (!value || typeof value !== 'object') return null;
  const username = String(value.username || '').trim();
  const password = String(value.password || '');
  const privateKey = String(value.privateKey || value.sshPrivateKey || '');
  const keyPassphrase = String(value.keyPassphrase || value.sshKeyPassphrase || '');
  const note = String(value.note || '').trim();
  const cli = Boolean(value.cli || value.accessCli);
  const web = Boolean(value.web || value.accessWeb);
  const requestedAuth = String(value.authMethod || value.sshAuthMethod || '').trim();
  const authMethod = requestedAuth === 'key' || requestedAuth === 'password' ? requestedAuth : (privateKey ? 'key' : 'password');
  const secrets = { password, privateKey, keyPassphrase };
  const flags = Object.fromEntries(SECRET_FIELDS.map(({ name, flag }) => [flag, Boolean(secrets[name] || value[flag])]));
  if (!username && !note && !cli && !web && !Object.values(flags).some(Boolean)) return null;
  return { username, ...secrets, ...flags, authMethod, note, cli, web };
}

function primaryAddress(item) {
  if (item.type === 'app') return item.ipPort || item.ip || '';
  const ports = resourceNetworkPorts(item);
  return ports.find((p) => p.ip)?.ip || item.ip || '';
}

function itemUrl(item) {
  const web = String(item.webUrl || '').trim();
  if (/^https?:\/\//i.test(web)) return web;
  if (item.type === 'app' && item.ipPort) return `http://${item.ipPort}`;
  return null;
}

function generatePassword(length = 20) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!#$%&*+-=?@_';
  const out = [];
  const buf = new Uint32Array(length);
  crypto.getRandomValues(buf);
  buf.forEach((n) => out.push(chars[n % chars.length]));
  return out.join('');
}

export function render(container, ctx) {
  const { el } = ctx;
  let items = [];
  let expandedId = null;
  let editingId = null;
  let canRead = false;
  const reason = el('p', { className: 'lb-empty' });
  reason.hidden = true;

  const search = el('input', {
    type: 'search', className: 'lb-input', placeholder: 'Search credentials...',
    autocomplete: 'off', spellcheck: false, value: ctx.query || '', 'aria-label': 'Search credentials',
  });
  const summary = el('div', { className: 'lb-summary' });
  summary.hidden = true;
  const list = el('div', { className: 'lb-results', role: 'list' });
  container.append(el('div', { className: 'lb-search' }, search), reason, summary, list);

  async function load() {
    try {
      const full = await ctx.client.fetchFull();
      canRead = full.credentials === 'included';
      reason.textContent = canRead ? '' : (EXCLUDED_TEXT[full.credentialsReason] || EXCLUDED_TEXT['missing-scope']);
      reason.hidden = canRead;
      items = (full.items || []).filter((i) => CRED_TYPES.includes(i.type));
      // Labby 1.0.15+ reports the key's scopes: show Edit / Add only when the
      // key may write credentials. Older Labby versions send no scopes; there
      // a failed save (403) still switches the view to read only.
      if (Array.isArray(full.scopes)) {
        const has = (scope) => full.scopes.includes(scope) || full.scopes.includes('*');
        writeDenied = !(has('inventory:write') && has('credentials:write'));
      }
      // Without read and write access there is nothing to list.
      if (!canRead && writeDenied) { list.replaceChildren(); summary.hidden = true; items = []; return; }
      draw();
    } catch (err) {
      summary.textContent = '';
      list.replaceChildren(el('p', { className: 'lb-empty' }, err.message));
    }
  }

  function matches(item, creds, q) {
    if (!q) return !!creds;
    const hay = [item.name, primaryAddress(item), item.webUrl, creds?.username, creds?.note, typeLabel(item)]
      .map((v) => String(v || '').toLowerCase());
    return hay.some((v) => v.includes(q));
  }

  function draw() {
    if (!canRead && writeDenied) return list.replaceChildren();
    const q = search.value.trim().toLowerCase();
    ctx.rememberQuery(search.value);
    const shown = items
      .filter((i) => matches(i, normalizeCredentials(i.credentials), q))
      .sort((a, b) => (normalizeCredentials(b.credentials) ? 1 : 0) - (normalizeCredentials(a.credentials) ? 1 : 0)
        || String(a.name).localeCompare(String(b.name)));
    summary.textContent = q
      ? `${shown.length} match${shown.length === 1 ? '' : 'es'}`
      : (writeDenied ? 'Read only' : '');
    summary.hidden = !summary.textContent;
    list.replaceChildren();
    if (!shown.length) {
      list.append(el('p', { className: 'lb-empty' }, q ? 'No matching resources found.' : 'No credentials saved yet. Search a resource to add some.'));
      return;
    }
    shown.forEach((item) => list.append(card(item)));
  }

  function card(item) {
    const creds = normalizeCredentials(item.credentials);
    const open = expandedId === item.id || editingId === item.id;
    const head = el('button', {
      className: 'lb-cred-head', type: 'button', 'aria-expanded': String(open),
      onclick: () => { expandedId = open ? null : item.id; if (open) editingId = null; draw(); },
    },
    el('span', { className: `lb-cred-lock${creds ? ' is-set' : ''}`, 'aria-hidden': 'true' }, creds ? '🔑' : '＋'),
    el('span', { className: 'lb-row-main' },
      el('span', { className: 'lb-row-name' }, item.name || '(unnamed)'),
      el('span', { className: 'lb-row-type' }, [typeLabel(item), primaryAddress(item)].filter(Boolean).join(' · '))),
    creds ? el('span', { className: 'lb-cred-tags' },
      ...[creds.cli ? 'CLI / SSH' : null, creds.web ? 'Web' : null].filter(Boolean).map((t) => el('span', { className: 'lb-chip is-badge' }, t)))
      : el('span', { className: 'lb-row-type' }, 'none'),
    el('span', { className: 'lb-cred-chev', 'aria-hidden': 'true' }, open ? '▴' : '▾'));

    const box = el('div', { className: `lb-cred${open ? ' is-open' : ''}`, role: 'listitem' }, head);
    if (editingId === item.id) box.append(editForm(item, creds));
    else if (open) box.append(detail(item, creds));
    return box;
  }

  function secretField(label, value, copyLabel) {
    const shown = { on: false };
    const text = el('span', {}, '••••••••••');
    const valueEl = el('span', { className: 'lb-cred-value is-secret' }, text);
    const eye = el('button', {
      className: 'lb-icon-btn', type: 'button', title: 'Show', 'aria-label': `Show ${label}`,
      onclick: () => {
        shown.on = !shown.on;
        text.textContent = shown.on ? value : '••••••••••';
        eye.replaceChildren(ctx.icon(shown.on ? 'eye' : 'eyeOff'));
        eye.title = shown.on ? 'Hide' : 'Show';
      },
    }, ctx.icon('eyeOff'));
    return field(label, valueEl, eye, copyBtn(value, copyLabel));
  }

  /** Stored, but Labby did not send the value. */
  function hiddenField(label) {
    return field(label, el('span', { className: 'lb-cred-value' }, el('span', {}, 'saved')), el('span', { className: 'lb-slot', 'aria-hidden': 'true' }));
  }

  function copyBtn(value, label) {
    return el('button', { className: 'lb-copy', type: 'button', onclick: () => ctx.copy(value, label) }, 'Copy');
  }

  /** Two fixed slots (eye | copy) so every Copy button lines up. */
  function field(label, valueEl, ...actions) {
    const slots = actions.length === 1 ? [el('span', { className: 'lb-slot', 'aria-hidden': 'true' }), ...actions] : actions;
    return el('div', { className: 'lb-cred-field' },
      el('span', { className: 'lb-cred-label' }, label),
      valueEl,
      el('span', { className: 'lb-row-actions' }, ...slots));
  }

  function detail(item, creds) {
    const wrap = el('div', { className: 'lb-cred-body' });
    if (!creds) {
      wrap.append(el('p', { className: 'lb-cred-note' }, 'No credentials stored for this resource.'));
    } else {
      if (creds.username) wrap.append(field('User', el('span', { className: 'lb-cred-value' }, el('span', {}, creds.username)), copyBtn(creds.username, 'username')));
      if (creds.authMethod === 'key') {
        if (creds.privateKey) {
          const lines = creds.privateKey.trim().split('\n').length;
          wrap.append(field('Key', el('span', { className: 'lb-cred-value' }, el('span', {}, `private key · ${lines} lines`)), copyBtn(creds.privateKey, 'SSH key')));
        } else if (creds.hasPrivateKey) wrap.append(hiddenField('Key'));
        if (creds.hasKeyPassphrase && !creds.keyPassphrase) wrap.append(hiddenField('Phrase'));
        if (creds.keyPassphrase) wrap.append(secretField('Phrase', creds.keyPassphrase, 'passphrase'));
      } else if (creds.password) {
        wrap.append(secretField('Pass', creds.password, 'password'));
      } else if (creds.hasPassword) {
        wrap.append(hiddenField('Pass'));
      }
    }
    // Note shares the row with the buttons, so the card stays compact.
    const actions = el('div', { className: 'lb-cred-actions' },
      creds?.note ? el('span', { className: 'lb-cred-note', title: creds.note }, creds.note) : el('span', { className: 'lb-spacer' }));
    const url = itemUrl(item);
    // Same size as the Copy buttons above, so the column lines up.
    if (url) actions.append(el('button', { className: 'lb-copy', type: 'button', onclick: () => ctx.openUrl(url) }, 'Open ↗'));
    if (!writeDenied) {
      actions.append(el('button', {
        className: 'lb-copy is-accent', type: 'button',
        onclick: () => { editingId = item.id; draw(); },
      }, creds ? 'Edit' : 'Add credentials'));
    }
    if (actions.children.length > 1 || creds?.note) wrap.append(actions);
    return wrap;
  }

  function editForm(item, creds) {
    const c = creds || { username: '', password: '', privateKey: '', keyPassphrase: '', authMethod: 'password', note: '', cli: false, web: false };
    const input = (props) => el('input', { className: 'lb-input', autocomplete: 'off', spellcheck: false, ...props });
    const username = input({ type: 'text', value: c.username, placeholder: 'optional, e.g. admin' });
    const auth = el('select', { className: 'lb-select' },
      el('option', { value: 'password' }, 'Password'),
      el('option', { value: 'key' }, 'SSH private key'));
    auth.value = c.authMethod;
    const password = input({ type: 'password', value: c.password, placeholder: '••••••••', autocomplete: 'new-password' });
    const privateKey = el('textarea', { className: 'lb-input lb-textarea', rows: 5, spellcheck: false, placeholder: '-----BEGIN OPENSSH PRIVATE KEY-----' });
    privateKey.value = c.privateKey;
    const passphrase = input({ type: 'password', value: c.keyPassphrase, placeholder: 'optional passphrase', autocomplete: 'new-password' });
    const note = input({ type: 'text', value: c.note, placeholder: 'e.g. local admin, recovery user' });
    const cli = el('input', { type: 'checkbox', className: 'lb-switch', role: 'switch', checked: c.cli, 'aria-label': 'CLI / SSH' });
    const web = el('input', { type: 'checkbox', className: 'lb-switch', role: 'switch', checked: c.web, 'aria-label': 'Web' });

    const reveal = (target) => {
      const btn = el('button', {
        className: 'lb-icon-btn', type: 'button', title: 'Show / hide', 'aria-label': 'Show or hide',
        onclick: () => {
          target.type = target.type === 'password' ? 'text' : 'password';
          btn.replaceChildren(ctx.icon(target.type === 'password' ? 'eyeOff' : 'eye'));
        },
      }, ctx.icon('eyeOff'));
      return btn;
    };

    // A stored secret that was not sent stays empty here and is kept on save.
    const inputs = { password, privateKey, keyPassphrase: passphrase };
    const removals = new Set();
    const removeSecret = ({ name, flag }) => {
      if (!c[flag] || c[name]) return null;
      const target = inputs[name];
      const btn = el('button', { className: 'lb-copy', type: 'button' }, 'Remove');
      const sync = () => {
        const removing = removals.has(name);
        target.placeholder = removing ? 'Removed when you save' : 'Saved, leave empty to keep';
        btn.textContent = removing ? 'Undo' : 'Remove';
      };
      btn.addEventListener('click', () => {
        if (removals.has(name)) removals.delete(name);
        else { removals.add(name); target.value = ''; }
        sync();
      });
      target.addEventListener('input', () => { if (target.value) removals.delete(name); sync(); });
      sync();
      return btn;
    };
    const [removePassword, removeKey, removePhrase] = SECRET_FIELDS.map(removeSecret);

    const pwPanel = el('div', { className: 'lb-form-panel' },
      el('label', { className: 'lb-form-label' }, 'Password',
        el('span', { className: 'lb-input-row' }, password, reveal(password),
          el('button', { className: 'lb-copy is-wide', type: 'button', title: 'Generate a strong password', onclick: () => { password.value = generatePassword(); password.type = 'text'; password.dispatchEvent(new Event('input')); } }, 'Generate'), removePassword)));
    const keyPanel = el('div', { className: 'lb-form-panel' },
      el('label', { className: 'lb-form-label' }, 'SSH private key', privateKey, removeKey),
      el('label', { className: 'lb-form-label' }, 'Key passphrase (optional)', el('span', { className: 'lb-input-row' }, passphrase, reveal(passphrase), removePhrase)));
    const syncAuth = () => { pwPanel.hidden = auth.value !== 'password'; keyPanel.hidden = auth.value !== 'key'; };
    auth.addEventListener('change', syncAuth);
    syncAuth();

    const saveBtn = el('button', { className: 'lb-btn is-yellow', type: 'button' }, 'Save');
    const cancelBtn = el('button', { className: 'lb-btn is-plain', type: 'button', onclick: () => { editingId = null; draw(); } }, 'Cancel');
    let removeArmed = false;
    const removeBtn = creds ? el('button', {
      className: 'lb-btn is-danger', type: 'button',
      onclick: async () => {
        if (!removeArmed) { removeArmed = true; removeBtn.textContent = 'Really remove?'; return; }
        await persist(null, 'Credentials removed');
      },
    }, 'Remove') : null;

    async function persist(next, okText) {
      [saveBtn, cancelBtn, removeBtn].forEach((b) => { if (b) b.disabled = true; });
      try {
        await ctx.client.saveCredentials(item.id, next);
        ctx.toast(okText);
        editingId = null;
        expandedId = item.id;
        await load();
      } catch (err) {
        if (err.status === 403) {
          writeDenied = true;
          editingId = null;
          ctx.toast('This API key may not change credentials.', 'warn');
          draw();
          return;
        }
        ctx.toast(err.message, 'error');
        [saveBtn, cancelBtn, removeBtn].forEach((b) => { if (b) b.disabled = false; });
      }
    }

    saveBtn.addEventListener('click', () => {
      const isKey = auth.value === 'key';
      const next = normalizeCredentials({
        username: username.value,
        // Keep the inactive method's secret like Labby does, so switching back loses nothing.
        password: password.value,
        privateKey: privateKey.value,
        keyPassphrase: passphrase.value,
        authMethod: isKey ? 'key' : 'password',
        note: note.value,
        cli: cli.checked,
        web: web.checked,
      });
      const change = next || { username: '', note: '', cli: false, web: false, authMethod: auth.value };
      let keepsSecret = false;
      SECRET_FIELDS.forEach(({ name, flag, clear }) => {
        delete change[flag];
        if (change[name]) return;
        // Emptying a value that was shown, or Remove, deletes it.
        if (removals.has(name) || (c[name] && !inputs[name].value)) change[clear] = true;
        else if (c[flag]) keepsSecret = true;
      });
      const remains = next || keepsSecret;
      persist(remains ? change : null, remains ? 'Credentials saved' : 'Credentials removed');
    });

    const form = el('div', { className: 'lb-cred-body lb-form' },
      el('label', { className: 'lb-form-label' }, 'Username', username),
      el('label', { className: 'lb-form-label' }, 'Auth method', auth),
      pwPanel, keyPanel,
      el('label', { className: 'lb-form-label' }, 'Credential note', note),
      el('label', { className: 'lb-switch-row' }, el('span', {}, el('b', {}, 'CLI / SSH'), el('small', {}, 'Show a CLI button in Labby')), cli),
      el('label', { className: 'lb-switch-row' }, el('span', {}, el('b', {}, 'Web'), el('small', {}, 'Usable for the web interface')), web),
      el('div', { className: 'lb-cred-actions' }, removeBtn, el('span', { className: 'lb-spacer' }), cancelBtn, saveBtn));
    requestAnimationFrame(() => username.focus());
    return form;
  }

  search.addEventListener('input', draw);
  load();
  requestAnimationFrame(() => search.focus());
}
