// Builds docs/theme-sheet.html: one design sheet per Labby theme.
// The colours are read from app/styles.css and the names from app/script.js,
// so the sheet always matches the shipped themes.
//
//   node docs/build-theme-sheet.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const css = readFileSync(join(root, 'app/styles.css'), 'utf8');
const js = readFileSync(join(root, 'app/script.js'), 'utf8');

const roles = [
  ['--bg', 'Page background'],
  ['--bg-bottom', 'Lower page background'],
  ['--phone', 'App surface (dialogs, bars)'],
  ['--panel', 'Panels, cards, inputs'],
  ['--text', 'Main text'],
  ['--muted', 'Secondary text, labels, placeholders'],
  ['--line', 'Borders, outlines, dots'],
  ['--yellow', 'Accent: primary buttons, active states, focus'],
  ['--mint', 'Soft success tint'],
  ['--blue', 'Soft info tint'],
  ['--danger', 'Delete, errors, Clear All'],
  ['--type-hardware', 'Type colour: Hardware'],
  ['--type-vm', 'Type colour: VM'],
  ['--type-lxc', 'Type colour: LXC'],
  ['--type-app', 'Type colour: App'],
  ['--type-network', 'Type colour: Network'],
  ['--scroll-thumb', 'Scrollbar'],
];

function parseBlock(body) {
  const vars = {};
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) vars[m[1]] = m[2].trim();
  return vars;
}

const base = parseBlock(css.match(/:root\s*\{([^}]*)\}/)[1]);
const themes = [];
const names = Object.fromEntries([...js.matchAll(/\{ id: '([\w-]+)',\s*name: '([^']+)',\s*dark: (true|false)/g)].map((m) => [m[1], { name: m[2], dark: m[3] === 'true' }]));
for (const [id, meta] of Object.entries(names)) {
  if (id === 'light') { themes.push({ id, ...meta, vars: base }); continue; }
  const m = css.match(new RegExp(`:root\\[data-theme='${id}'\\]\\s*\\{([^}]*)\\}`));
  if (m) themes.push({ id, ...meta, vars: { ...base, ...parseBlock(m[1]) } });
}

function rgb(hex) {
  const h = hex.replace('#', '');
  if (!/^[0-9a-f]{6}$/i.test(h)) return null;
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
}
function lum(hex) {
  const c = rgb(hex);
  if (!c) return null;
  const [r, g, b] = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const la = lum(a); const lb = lum(b);
  if (la == null || lb == null) return null;
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function checkRow(label, fg, bg, min, soft = false) {
  const r = contrast(fg, bg);
  if (r == null) return '';
  const ok = r >= min;
  const cls = ok ? 'ok' : (soft ? 'warn' : 'bad');
  const word = ok ? 'OK' : (soft ? 'Subtle' : 'Low');
  return `<tr><td>${esc(label)}</td><td class="num">${r.toFixed(1)} : 1</td><td><span class="badge ${cls}">${word}</span> <span class="hint">min ${min}</span></td></tr>`;
}

function sheet(t) {
  const v = t.vars;
  const style = Object.entries(v).map(([k, val]) => `${k}:${val}`).join(';');
  const swatches = roles.filter(([k]) => v[k]).map(([k, role]) => `
      <div class="sw"><span class="chip" style="background:${esc(v[k])}"></span><div><code>${esc(k)}</code><b>${esc(v[k])}</b><small>${esc(role)}</small></div></div>`).join('');
  const checks = [
    checkRow('Text on panel', v['--text'], v['--panel'], 7),
    checkRow('Muted text on panel', v['--muted'], v['--panel'], 4.5),
    checkRow('Text on surface', v['--text'], v['--phone'], 7),
    checkRow('Button text on accent', '#1d1d1f', v['--yellow'], 4.5),
    checkRow('Text on secondary button', v['--text'], v['--panel'], 7),
    checkRow('Borders against panel', v['--line'], v['--panel'], 3, true),
  ].join('');
  return `
  <section class="theme" id="${esc(t.id)}">
    <header class="theme-head"><h2>${esc(t.name)}</h2><span class="tag">${t.dark ? 'Dark' : 'Light'}</span><code>data-theme="${esc(t.id)}"</code></header>
    <div class="theme-grid">
      <div class="preview" style="${esc(style)}">
        <div class="p-app">
          <div class="p-panel">
            <h3>Topology</h3>
            <p class="p-text">Proxmox Node 1 <span class="p-muted">Hypervisor</span></p>
            <input class="p-input" placeholder="Search name, IP, type or subnet..." />
            <div class="p-row p-nav">
              <button class="p-btn p-secondary">🌐 IP View</button>
              <button class="p-btn p-primary">Topology</button>
              <button class="p-btn p-secondary">🗄️ Rack View</button>
              <span class="p-switch"><b>Graph</b><i>Tree</i></span>
            </div>
            <div class="p-row">
              <button class="p-btn p-primary">Save changes</button>
              <button class="p-btn">Cancel</button>
              <button class="p-btn p-danger">Delete</button>
            </div>
            <div class="p-row">
              <span class="p-type" style="background:var(--type-hardware)">Hardware</span>
              <span class="p-type" style="background:var(--type-vm)">VM</span>
              <span class="p-type" style="background:var(--type-lxc)">LXC</span>
              <span class="p-type" style="background:var(--type-app)">App</span>
              <span class="p-type" style="background:var(--type-network)">Network</span>
            </div>
            <div class="p-row">
              <span class="p-status"><i style="background:#3fbf6f"></i>Online</span>
              <span class="p-status"><i style="background:#e0707e"></i>Offline</span>
              <span class="p-stats">43 visible / 43 total</span>
            </div>
          </div>
          <div class="p-map">
            <div class="p-node" style="left:50%;top:18px;background:var(--type-hardware)">◆</div>
            <div class="p-label" style="left:50%;top:58px">Core Switch</div>
            <svg class="p-lines" viewBox="0 0 300 150" preserveAspectRatio="none"><path d="M150 40 V75 Q150 82 143 82 H82 Q75 82 75 89 V112 M150 75 V112 M150 82 H218 Q225 82 225 89 V112"/></svg>
            <div class="p-node" style="left:25%;top:112px;background:var(--type-vm)">▣</div>
            <div class="p-node" style="left:50%;top:112px;background:var(--type-lxc)">▤</div>
            <div class="p-node" style="left:75%;top:112px;background:var(--type-app)">●</div>
          </div>
        </div>
      </div>
      <div class="info">
        <h4>Colours</h4>
        <div class="swatches">${swatches}</div>
        <h4>Contrast (WCAG)</h4>
        <table class="checks"><tbody>${checks}</tbody></table>
      </div>
    </div>
  </section>`;
}

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Labby Theme Sheet</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link href="https://fonts.googleapis.com/css2?family=Space+Mono:wght@400;700&family=Inter:wght@400;600;700&display=swap" rel="stylesheet" />
<style>
  :root { --ink:#202126; --soft:#575a64; --rule:#d9d4c7; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #f4f1ea; color: var(--ink); font: 15px/1.5 Inter, system-ui, sans-serif; }
  .page { max-width: 1180px; margin: 0 auto; padding: 40px 24px 80px; }
  h1 { font: 700 2rem/1.2 'Space Mono', monospace; margin: 0 0 .4rem; }
  .lead { color: var(--soft); margin: 0 0 1.4rem; max-width: 70ch; }
  nav.toc { display: flex; flex-wrap: wrap; gap: .4rem; margin-bottom: 2.2rem; }
  nav.toc a { padding: .3rem .7rem; border: 2px solid var(--ink); border-radius: 999px; color: var(--ink); text-decoration: none; font: 700 .8rem 'Space Mono', monospace; }
  nav.toc a:hover { background: #f4d371; }
  .theme { padding: 28px 0; border-top: 2px solid var(--rule); }
  .theme-head { display: flex; align-items: baseline; gap: .8rem; flex-wrap: wrap; margin-bottom: 1rem; }
  .theme-head h2 { margin: 0; font: 700 1.4rem 'Space Mono', monospace; }
  .tag { padding: .1rem .55rem; border-radius: 999px; background: var(--ink); color: #fff; font: 700 .72rem 'Space Mono', monospace; }
  .theme-head code { color: var(--soft); font-size: .8rem; }
  .theme-grid { display: grid; grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr); gap: 24px; align-items: start; }
  @media (max-width: 900px) { .theme-grid { grid-template-columns: 1fr; } }
  h4 { margin: 0 0 .6rem; font: 700 .78rem 'Space Mono', monospace; text-transform: uppercase; letter-spacing: .05em; color: var(--soft); }
  .swatches { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: .5rem .9rem; margin-bottom: 1.3rem; }
  .sw { display: flex; gap: .6rem; align-items: center; }
  .sw .chip { flex: 0 0 34px; height: 34px; border-radius: 8px; border: 1px solid rgba(0,0,0,.25); }
  .sw div { display: grid; line-height: 1.25; min-width: 0; }
  .sw code { font-size: .72rem; color: var(--soft); }
  .sw b { font: 700 .8rem 'Space Mono', monospace; }
  .sw small { color: var(--soft); font-size: .72rem; }
  table.checks { border-collapse: collapse; width: 100%; font-size: .85rem; }
  table.checks td { padding: .35rem .4rem; border-bottom: 1px solid var(--rule); }
  table.checks td.num { font: 700 .8rem 'Space Mono', monospace; white-space: nowrap; }
  .badge { padding: .05rem .45rem; border-radius: 6px; font: 700 .72rem 'Space Mono', monospace; }
  .badge.ok { background: #cdeed7; color: #165c2e; }
  .badge.bad { background: #f8d4d4; color: #8a1f1f; }
  .badge.warn { background: #f6e7bf; color: #6b4e0c; }
  .hint { color: var(--soft); font-size: .72rem; }

  /* Live preview: every colour below comes from the theme's own variables. */
  .preview { border-radius: 18px; padding: 16px; background: var(--bg); color: var(--text); border: 1px solid rgba(0,0,0,.15); }
  .p-app { display: grid; gap: 12px; }
  .p-panel { background: var(--panel); border: 2px solid var(--line); border-radius: 14px; padding: 14px; display: grid; gap: 10px; }
  .p-panel h3 { margin: 0; font: 700 1.05rem 'Space Mono', monospace; }
  .p-text { margin: 0; font: 700 .85rem 'Space Mono', monospace; }
  .p-muted { color: var(--muted); font-weight: 400; font-size: .75rem; margin-left: .4rem; }
  .p-input { width: 100%; padding: .5rem .7rem; border: 2px solid var(--line); border-radius: 10px; background: var(--bg); color: var(--text); font: .8rem 'Space Mono', monospace; }
  .p-input::placeholder { color: color-mix(in srgb, var(--muted) 78%, transparent); }
  .p-row { display: flex; flex-wrap: wrap; gap: .4rem; align-items: center; }
  /* Button system (same in every theme): primary = accent + dark text, secondary = neutral surface, danger = outline. */
  .p-btn { padding: .45rem .8rem; border: 2px solid var(--line); border-radius: 10px; background: var(--panel); color: var(--text); font: 700 .75rem 'Space Mono', monospace; }
  [data-dark] .p-btn { background: color-mix(in srgb, var(--line) 22%, var(--panel)); }
  .p-btn.p-primary { background: var(--yellow); color: #1d1d1f; }
  [data-dark] .p-btn.p-primary { border-color: color-mix(in srgb, var(--yellow) 60%, var(--line)); }
  .p-nav .p-btn { border-radius: 14px; }
  .p-switch { display: inline-flex; gap: 3px; margin-left: auto; padding: 3px; border: 2px solid var(--line); border-radius: 12px; background: var(--panel); font: 700 .68rem 'Space Mono', monospace; }
  .p-switch b, .p-switch i { font-style: normal; padding: .2rem .55rem; border-radius: 8px; border: 2px solid var(--line); }
  .p-switch b { background: var(--yellow); color: #1d1d1f; }
  .p-switch i { background: var(--panel); color: var(--text); }
  [data-dark] .p-switch i { background: color-mix(in srgb, var(--line) 22%, var(--panel)); }
  [data-dark] .p-lines path { stroke: color-mix(in srgb, var(--line) 55%, var(--text)); }
  .p-btn.p-danger { background: transparent; color: var(--danger); border-color: var(--danger); }
  .p-type { padding: .2rem .55rem; border: 2px solid var(--line); border-radius: 999px; color: var(--text); font: 700 .7rem 'Space Mono', monospace; }
  .p-status { display: inline-flex; align-items: center; gap: .35rem; padding: .2rem .55rem; border: 2px solid var(--line); border-radius: 8px; font: 700 .7rem 'Space Mono', monospace; }
  .p-status i { width: 9px; height: 9px; border-radius: 50%; }
  .p-stats { padding: .25rem .6rem; border-radius: 8px; background: color-mix(in srgb, var(--line) 28%, var(--panel)); color: var(--text); font: 700 .7rem 'Space Mono', monospace; }
  .p-map { position: relative; height: 170px; border: 2px solid var(--line); border-radius: 14px; background-color: var(--panel);
    background-image: radial-gradient(circle at center, color-mix(in srgb, var(--line) 22%, transparent) 1.2px, transparent 1.3px); background-size: 22px 22px; overflow: hidden; }
  .p-lines { position: absolute; inset: 0; width: 100%; height: 100%; }
  .p-lines path { fill: none; stroke: color-mix(in srgb, var(--line) 62%, var(--panel)); stroke-width: 2.2; vector-effect: non-scaling-stroke; }
  .p-node { position: absolute; transform: translateX(-50%); width: 32px; height: 32px; border-radius: 50%; border: 2px solid var(--line); display: grid; place-items: center; color: var(--text); font-size: .8rem; z-index: 1; }
  .p-label { position: absolute; transform: translateX(-50%); padding: .1rem .45rem; border: 2px solid color-mix(in srgb, var(--line) 74%, transparent); border-radius: 7px; background: var(--phone); color: var(--text); font: 800 .62rem 'Space Mono', monospace; z-index: 1; white-space: nowrap; }

  /* Print / PDF: A4 landscape, one theme per page, no white borders. */
  @page { size: 297mm 210mm; margin: 0; }
  @media print {
    html, body { background: #f4f1ea; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .page { max-width: none; margin: 0; padding: 0; }
    .page > h1, .page > .lead, nav.toc { display: none; }
    .theme { width: 297mm; height: 210mm; padding: 7mm 12mm; border: 0; overflow: hidden; break-after: page; page-break-after: always; background: #f4f1ea; }
    .theme:last-of-type { break-after: auto; page-break-after: auto; }
    .theme-head { margin-bottom: .6rem; }
    .theme-grid { grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr); gap: 16px; }
    .swatches { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .25rem .8rem; margin-bottom: .7rem; }
    .sw .chip { flex-basis: 22px; height: 22px; border-radius: 6px; }
    .sw code, .sw small { font-size: .62rem; }
    .sw b { font-size: .7rem; }
    h4 { margin-bottom: .35rem; }
    table.checks { font-size: .72rem; }
    table.checks td { padding: .18rem .35rem; }
  }
</style>
</head>
<body>
<main class="page">
  <h1>Labby Theme Sheet</h1>
  <p class="lead">One sheet per built-in theme: a live preview of the main UI parts, every colour variable with its role, and contrast checks. Generated from <code>app/styles.css</code> with <code>node docs/build-theme-sheet.mjs</code>.</p>
  <nav class="toc">${themes.map((t) => `<a href="#${esc(t.id)}">${esc(t.name)}</a>`).join('')}</nav>
  ${themes.map((t) => sheet(t).replace('class="preview"', `class="preview"${t.dark ? ' data-dark' : ''}`)).join('\n')}
</main>
</body>
</html>
`;

writeFileSync(join(root, 'docs/theme-sheet.html'), html);
console.log(`Wrote docs/theme-sheet.html with ${themes.length} themes: ${themes.map((t) => t.name).join(', ')}`);
