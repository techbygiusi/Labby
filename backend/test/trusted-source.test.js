const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const os = require('node:os');
const { LAN, FOREIGN, CF, SECRETS, TOKENS, startServer, leaks } = require('./helpers');

// ── Test tokens signed with throwaway keys ─────────────────────────────────
function signingKey(kid) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return { kid, privateKey, publicKey, jwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' } };
}
const KEY = signingKey('key-1');
const OTHER = signingKey('key-1');
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const now = () => Math.floor(Date.now() / 1000);

function accessToken({ key = KEY, header = {}, ...claims } = {}) {
  const head = b64({ alg: 'RS256', kid: key.kid, typ: 'JWT', ...header });
  const body = b64({ iss: `https://${CF.team}`, aud: [CF.aud], email: 'person@test.invalid', exp: now() + 300, iat: now(), ...claims });
  return `${head}.${body}.${crypto.sign('RSA-SHA256', Buffer.from(`${head}.${body}`), key.privateKey).toString('base64url')}`;
}

function withServer(name, options, fn) {
  if (typeof options === 'function') { fn = options; options = {}; }
  test(name, async () => {
    const server = await startServer({ jwks: { keys: [KEY.jwk] }, ...options });
    try { await fn(server); } finally { await server.stop(); }
  });
}

async function read(server, options = {}) {
  return server.call('GET', '/api/agent/inventory', { token: TOKENS.secretReader, ...options });
}
async function assertReveals(server, options, message) {
  const res = await read(server, options);
  assert.equal(res.status, 200, message);
  assert.equal(res.json.credentials, 'included', message);
  assert.equal(res.json.items[0].credentials.password, SECRETS.password, message);
  assert.equal(res.headers.get('cache-control'), 'no-store');
}
async function assertHides(server, options, message, reason = 'untrusted-source') {
  const res = await read(server, options);
  assert.equal(res.status, 200, message);
  assert.equal(res.json.credentials, 'excluded', message);
  assert.equal(res.json.credentialsReason, reason, message);
  assert.deepEqual(leaks(res.text), [], message);
}

// ── Networks ───────────────────────────────────────────────────────────────
withServer('trusted network reads secrets, any other network does not', async (server) => {
  for (const from of [LAN, `::ffff:${LAN}`, '::ffff:a0a:1405', 'fd00:1::7']) await assertReveals(server, { from }, from);
  for (const from of [FOREIGN, '10.10.21.5', 'fd00:2::7', `::ffff:${FOREIGN}`, '::1']) await assertHides(server, { from }, from);
});

withServer('nothing is trusted without configuration', { env: {} }, async (server) => {
  for (const from of [LAN, '127.0.0.1', null]) await assertHides(server, { from }, String(from));
  await assertHides(server, { headers: { 'Cf-Access-Jwt-Assertion': accessToken() } }, 'token without configuration');
  assert.deepEqual(server.jwksCalls(), []);
});

withServer('invalid networks are ignored', { env: { LABBY_TRUSTED_NETWORKS: '10.10.20.0/99,nonsense,10.10.40.0/24' } }, async (server) => {
  await assertHides(server, { from: LAN });
  await assertReveals(server, { from: '10.10.40.1' });
  assert.match(server.log(), /"nonsense" is not a valid network/);
});

withServer('X-Real-IP only counts from the bundled nginx', async (server) => {
  const own = Object.values(os.networkInterfaces()).flat().find((entry) => entry.family === 'IPv4' && !entry.internal);
  if (!own) return;
  const res = await fetch(`http://${own.address}:${server.port}/api/agent/inventory`, { headers: { Authorization: `Bearer ${TOKENS.secretReader}`, 'X-Real-IP': LAN } });
  assert.deepEqual(leaks(await res.text()), []);
});

// ── Scopes ─────────────────────────────────────────────────────────────────
withServer('keys without the explicit scope get no secrets in a trusted network', async (server) => {
  for (const name of ['wildcard', 'reader', 'writer', 'full']) await assertHides(server, { token: TOKENS[name] }, name, 'missing-scope');
  const full = await read(server, { token: TOKENS.full });
  assert.equal(full.json.items[0].credentials.hasPassword, true);
  const reader = await read(server, { token: TOKENS.reader });
  assert.ok(!reader.text.includes('test-user'), 'no credential metadata without a credentials scope');
});

// ── Proxies ────────────────────────────────────────────────────────────────
withServer('X-Forwarded-For only counts behind a trusted proxy', async (server) => {
  const proxy = '10.10.30.2';
  const xff = (value) => ({ 'X-Forwarded-For': value });
  await assertHides(server, { from: FOREIGN, headers: xff(LAN) }, 'forged header, no proxy');
  await assertReveals(server, { from: LAN, headers: xff(FOREIGN) }, 'direct connection ignores the header');
  await assertReveals(server, { from: proxy, headers: xff(LAN) }, 'LAN client behind the proxy');
  await assertReveals(server, { from: proxy, headers: xff(`${FOREIGN}, ${LAN}, ${proxy}`) }, 'right to left');
  await assertHides(server, { from: proxy, headers: xff(`${LAN}, ${FOREIGN}`) }, 'client forged the left entry');
  await assertHides(server, { from: proxy, headers: xff(`${LAN}, nonsense`) }, 'unreadable entry');
  await assertHides(server, { from: proxy }, 'proxy without header');
});

withServer('a proxy inside a trusted network is not trusted itself', { env: { LABBY_TRUSTED_NETWORKS: '10.10.20.0/24', LABBY_TRUSTED_PROXIES: '10.10.20.2/32' } }, async (server) => {
  await assertHides(server, { from: '10.10.20.2' });
  await assertHides(server, { from: '10.10.20.2', headers: { 'X-Forwarded-For': FOREIGN } });
  await assertReveals(server, { from: '10.10.20.2', headers: { 'X-Forwarded-For': LAN } });
});

// ── Cloudflare ─────────────────────────────────────────────────────────────
withServer('requests through Cloudflare are not trusted because of a LAN address', async (server) => {
  const proxied = { 'X-Forwarded-For': LAN };
  for (const headers of [
    { 'Cf-Connecting-IP': FOREIGN }, { 'Cf-Connecting-IP': LAN }, { 'Cf-Ray': 'test' }, { 'Cf-Access-Jwt-Assertion': 'x.y.z' }, { 'Cf-Connecting-IP': '' },
    { 'Cf-Connecting-IP': FOREIGN, 'Cf-Access-Authenticated-User-Email': 'person@test.invalid' },
  ]) {
    await assertHides(server, { from: LAN, headers }, JSON.stringify(headers));
    await assertHides(server, { from: '10.10.30.2', headers: { ...headers, ...proxied } }, `proxy ${JSON.stringify(headers)}`);
  }
  await assertHides(server, { from: FOREIGN, headers: { 'Cf-Access-Authenticated-User-Email': 'person@test.invalid' } }, 'forged email');
});

withServer('a valid Cloudflare Access token is trusted', async (server) => {
  const token = accessToken();
  await assertReveals(server, { from: FOREIGN, headers: { 'Cf-Access-Jwt-Assertion': token, 'Cf-Connecting-IP': FOREIGN } });
  await assertReveals(server, { from: FOREIGN, headers: { 'Cf-Access-Jwt-Assertion': accessToken({ exp: now() - 20, aud: CF.aud }) } }, 'small clock difference');
  assert.deepEqual(server.jwksCalls(), [`https://${CF.team}/cdn-cgi/access/certs`], 'keys are cached');
  assert.match(server.log(), /"via":"cloudflare-access","source":"person@test\.invalid"/);
  assert.ok(!server.log().includes(token));
});

withServer('invalid Cloudflare Access tokens are refused', async (server) => {
  const valid = accessToken();
  const [head, body, signature] = valid.split('.');
  const unsigned = `${b64({ alg: 'none', kid: KEY.kid })}.${body}.`;
  const hmacHead = b64({ alg: 'HS256', kid: KEY.kid });
  const hmac = crypto.createHmac('sha256', KEY.publicKey.export({ type: 'spki', format: 'pem' })).update(`${hmacHead}.${body}`).digest('base64url');
  const cases = {
    expired: accessToken({ exp: now() - 600 }),
    'no exp': accessToken({ exp: undefined }),
    'text exp': accessToken({ exp: '9999999999' }),
    'not yet valid': accessToken({ nbf: now() + 600 }),
    'wrong aud': accessToken({ aud: ['other'] }),
    'no aud': accessToken({ aud: undefined }),
    'wrong iss': accessToken({ iss: 'https://evil.cloudflareaccess.com' }),
    'other key, same kid': accessToken({ key: OTHER }),
    'changed claims': `${head}.${b64({ iss: `https://${CF.team}`, aud: CF.aud, exp: now() + 9999 })}.${signature}`,
    unsigned,
    'HS256 with the public key': `${hmacHead}.${body}.${hmac}`,
    'no signature': `${head}.${body}.`,
    garbage: 'a.b.c',
  };
  for (const [name, token] of Object.entries(cases)) await assertHides(server, { from: LAN, headers: { 'Cf-Access-Jwt-Assertion': token } }, name);
});

withServer('unknown key ids do not trigger a request each', async (server) => {
  for (let i = 0; i < 5; i += 1) await assertHides(server, { headers: { 'Cf-Access-Jwt-Assertion': accessToken({ header: { kid: `made-up-${i}` } }) } });
  assert.equal(server.jwksCalls().length, 1);
});

test('rotated signing keys are picked up after the retry pause', async (t) => {
  const { createTrustedSource } = require('../trusted-source');
  const next = signingKey('key-2');
  let keys = [KEY.jwk];
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls += 1; return new Response(JSON.stringify({ keys })); });
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const check = createTrustedSource({ LABBY_CF_ACCESS_TEAM_DOMAIN: `https://${CF.team}/`, LABBY_CF_ACCESS_AUD: CF.aud }, () => {});
  const request = (token) => ({ socket: { remoteAddress: FOREIGN }, get: (name) => (name === 'Cf-Access-Jwt-Assertion' ? token : undefined) });
  assert.equal((await check(request(accessToken()))).trusted, true);
  keys = [next.jwk];
  assert.equal((await check(request(accessToken({ key: next })))).trusted, false);
  t.mock.timers.tick(61 * 1000);
  assert.deepEqual(await check(request(accessToken({ key: next }))), { trusted: true, via: 'cloudflare-access', identity: 'person@test.invalid' });
  assert.equal((await check(request(accessToken()))).trusted, false);
  assert.equal(calls, 2);
});

// ── Log and CORS ───────────────────────────────────────────────────────────
withServer('access to secrets is logged without values', async (server) => {
  await assertReveals(server);
  await server.call('POST', '/api/ssh/start', { body: { itemId: 'srv-1' } });
  const entries = server.log().split('\n').filter((line) => line.startsWith('secret-access ')).map((line) => JSON.parse(line.slice(14)));
  assert.deepEqual(entries.map(({ time, ...entry }) => entry), [
    { action: 'inventory', via: 'network', source: LAN, key: 'secretReader', itemIds: ['srv-1', 'key-1', 'old-1'] },
    { action: 'ssh-start', via: 'network', source: LAN, itemIds: ['srv-1'] },
  ]);
  assert.ok(entries.every((entry) => Date.parse(entry.time)));
  assert.deepEqual(leaks(server.log()), []);
});

withServer('only extensions may send cookies across origins', { env: { CORS_ORIGINS: 'https://other.test.invalid' } }, async (server) => {
  const cors = async (Origin) => (await read(server, { headers: { Origin } })).headers;
  assert.equal((await cors('chrome-extension://abcdef')).get('access-control-allow-credentials'), 'true');
  const listed = await cors('https://other.test.invalid');
  assert.equal(listed.get('access-control-allow-origin'), 'https://other.test.invalid');
  assert.equal(listed.get('access-control-allow-credentials'), null);
  assert.equal((await cors('https://evil.test.invalid')).get('access-control-allow-origin'), null);
});
