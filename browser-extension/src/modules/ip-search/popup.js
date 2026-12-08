/*
 * IP Search popup view. Mirrors Labby's IP view (grouping, sorting, filter)
 * and adds browser-only helpers: copy, open, ping and free-address hints.
 */

import {
  collectIPs, matchesQuery, groupBySubnet, freeIPs, typeLabel, networkPortSpeedLabel,
  isIPv4, ipInSubnet, toIPv4Int,
} from '../../core/ip-utils.js';

let pingDenied = false;

export function render(container, ctx) {
  const { el } = ctx;
  const items = ctx.inventory.items;
  const networks = items.filter((i) => i.type === 'network');
  const allIPs = collectIPs(items);

  const search = el('input', {
    type: 'search', className: 'lb-input', placeholder: 'Search IP or hostname...',
    autocomplete: 'off', spellcheck: false, value: ctx.query || '', 'aria-label': 'Search IP or hostname',
  });
  const summary = el('div', { className: 'lb-summary' });
  const results = el('div', { className: 'lb-results', role: 'list' });
  container.append(el('div', { className: 'lb-search' }, search), summary, results);

  function draw() {
    const query = search.value.trim().toLowerCase();
    ctx.rememberQuery(search.value);
    results.replaceChildren();
    const matched = allIPs.filter((e) => matchesQuery(e, query));
    const { groups, unmatched } = groupBySubnet(matched, networks);

    summary.textContent = query ? `${matched.length} match${matched.length === 1 ? '' : 'es'}` : '';
    summary.hidden = !query;

    if (isIPv4(query)) results.append(ipVerdict(query, ctx, networks));

    if (!matched.length) {
      if (!isIPv4(query)) {
        results.append(el('p', { className: 'lb-empty' }, query ? 'No matching IP addresses found.' : 'No IP addresses defined yet.'));
      }
      return;
    }

    groups.forEach(({ net, entries }) => results.append(subnetBlock(net, entries, query, ctx, allIPs)));
    if (unmatched.length) results.append(subnetBlock(null, unmatched, query, ctx, allIPs));
  }

  search.addEventListener('input', draw);
  search.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      const first = results.querySelector('.lb-row');
      if (first) first.click();
    }
  });
  draw();
  requestAnimationFrame(() => { search.focus(); search.select(); });
}

/** Card for an exact IPv4 query: used by whom, or free in which subnet. */
function ipVerdict(ip, ctx, networks) {
  const { el } = ctx;
  const ipInt = toIPv4Int(ip);
  const users = collectIPs(ctx.inventory.items).filter((e) => toIPv4Int(e.addr) === ipInt);
  const net = networks.find((n) => ipInSubnet(ip, n.subnet));
  const isGateway = net && String(net.gateway || '').split('/')[0].trim() === ip;

  let tone; let title; let text;
  if (users.length) {
    tone = 'used';
    title = `${ip} is in use`;
    text = users.map((u) => u.item.name).filter((v, i, a) => a.indexOf(v) === i).join(', ');
  } else if (isGateway) {
    tone = 'used';
    title = `${ip} is the gateway`;
    text = `${net.name} (${net.subnet})`;
  } else if (net) {
    tone = 'free';
    title = `${ip} is free`;
    text = `Not used in ${net.name} (${net.subnet})`;
  } else {
    tone = 'unknown';
    title = `${ip} is unknown`;
    text = 'Not inside any Labby network.';
  }
  return el('div', { className: `lb-verdict is-${tone}` },
    el('strong', {}, title),
    el('span', {}, text),
    el('button', { className: 'lb-copy', type: 'button', title: 'Copy', onclick: () => ctx.copy(ip) }, 'Copy'));
}

function subnetBlock(net, entries, query, ctx, allIPs) {
  const { el } = ctx;
  const head = el('div', { className: 'lb-subnet-head' });
  const label = el('span', { className: 'lb-subnet-label' }, net ? net.subnet : 'No subnet match');
  if (net?.networkColor && /^#[0-9a-f]{3,8}$/i.test(net.networkColor)) label.style.background = net.networkColor;
  head.append(label);
  if (net) label.title = net.name + (net.gateway ? ` · GW ${net.gateway}` : '');

  const block = el('section', { className: 'lb-subnet' }, head);

  if (net && !query) {
    const { free, total, used } = freeIPs(net, allIPs, 2);
    if (total) {
      const freeRow = el('div', { className: 'lb-free', title: `${used} of ${total} addresses used` }, el('span', { className: 'lb-free-label' }, 'Free'));
      free.forEach((ip) => freeRow.append(el('button', {
        className: 'lb-chip is-free', type: 'button', title: `Copy ${ip}`, onclick: () => ctx.copy(ip),
      }, ip)));
      if (!free.length) freeRow.append(el('span', { className: 'lb-free-label' }, '–'));
      head.append(freeRow); // same line as the subnet label, right-aligned
    }
  }

  entries.forEach((entry) => block.append(ipRow(entry, query, ctx)));
  return block;
}

function highlight(el, text, query) {
  const idx = query ? text.toLowerCase().indexOf(query) : -1;
  if (idx === -1) return [text];
  return [text.slice(0, idx), el('mark', { className: 'lb-hl' }, text.slice(idx, idx + query.length)), text.slice(idx + query.length)];
}

function entryUrl(entry) {
  const web = String(entry.item.webUrl || '').trim();
  if (/^https?:\/\//i.test(web)) return web;
  if (entry.port) return `http://${entry.addr}:${entry.port}`;
  return null;
}

function ipRow(entry, query, ctx) {
  const { el } = ctx;
  const addrText = entry.port ? `${entry.addr}:${entry.port}` : entry.addr;
  const portMeta = Number.isInteger(entry.networkPortIndex)
    ? ` · Port ${entry.networkPortIndex + 1}${entry.speed ? ` · ${networkPortSpeedLabel(entry.speed)}` : ''}`
    : '';

  const status = ctx.inventory.agentStatus?.[entry.item.id]?.ipStatus;
  const dot = el('span', {
    className: `lb-dot${status === 'online' ? ' is-online' : status === 'offline' ? ' is-offline' : ''}`,
    title: status ? `Agent status: ${status}` : 'No status yet',
  });

  const row = el('div', {
    className: 'lb-row', role: 'listitem', tabIndex: 0, title: `Click to copy ${entry.addr}`,
    onclick: () => ctx.copy(entry.addr),
    onkeydown: (ev) => { if (ev.key === 'Enter' && ev.target === row) ctx.copy(entry.addr); },
  },
  dot,
  el('span', { className: 'lb-row-addr' }, ...highlight(el, addrText, query)),
  el('span', { className: 'lb-row-main' },
    el('span', { className: 'lb-row-name' }, ...highlight(el, String(entry.item.name || ''), query)),
    el('span', { className: 'lb-row-type' }, `${typeLabel(entry.item)}${portMeta}`)));

  const actions = el('span', { className: 'lb-row-actions' });
  const url = entryUrl(entry);
  // Fixed slots (open | ping) so buttons line up in every row.
  if (!url) actions.append(el('span', { className: 'lb-slot', 'aria-hidden': 'true' }));
  if (url) {
    actions.append(el('button', {
      className: 'lb-icon-btn', type: 'button', title: `Open ${url}`, 'aria-label': 'Open',
      onclick: (ev) => { ev.stopPropagation(); ctx.openUrl(url); },
    }, '↗'));
  }
  if (!pingDenied && isIPv4(entry.addr)) {
    const pingBtn = el('button', {
      className: 'lb-icon-btn', type: 'button', title: 'Ping via Labby', 'aria-label': 'Ping',
      onclick: async (ev) => {
        ev.stopPropagation();
        pingBtn.disabled = true;
        pingBtn.textContent = '…';
        try {
          const result = await ctx.client.ping(entry.addr);
          dot.className = `lb-dot ${result === 'online' ? 'is-online' : 'is-offline'}`;
          dot.title = `Ping: ${result}`;
          ctx.toast(`${entry.addr} is ${result}`, result === 'online' ? 'ok' : 'warn');
        } catch (err) {
          if (err.status === 403) {
            pingDenied = true;
            ctx.toast('This API key has no ping:run scope.', 'warn');
            pingBtn.remove();
            return;
          }
          ctx.toast(err.message, 'error');
        }
        pingBtn.disabled = false;
        pingBtn.textContent = '◉';
      },
    }, '◉');
    actions.append(pingBtn);
  }
  row.append(actions);
  return row;
}
