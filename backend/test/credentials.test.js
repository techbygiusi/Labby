const test = require('node:test');
const assert = require('node:assert/strict');
const { FOREIGN, SECRETS, TOKENS, startServer, leaks, sha256 } = require('./helpers');

function withServer(name, fn) {
  test(name, async () => {
    const server = await startServer();
    try { await fn(server); } finally { await server.stop(); }
  });
}
const itemOf = (data, id) => data.items.find((item) => item.id === id);

/** Load, change one item's credentials, save: what the web app does. */
async function saveCredentials({ call }, id, credentials, itemPatch = {}) {
  const data = (await call('GET', '/api/data')).json;
  const item = itemOf(data, id);
  Object.assign(item, itemPatch);
  if (credentials === undefined) delete item.credentials; else item.credentials = credentials;
  const res = await call('POST', '/api/data', { body: data });
  assert.equal(res.status, 200);
}

// ── Reading ────────────────────────────────────────────────────────────────
withServer('GET /api/data contains no secrets and no key hashes, also from a trusted network', async ({ call }) => {
  const res = await call('GET', '/api/data');
  assert.equal(res.status, 200);
  assert.deepEqual(leaks(res.text), []);
  assert.deepEqual(itemOf(res.json, 'srv-1').credentials, {
    username: 'test-user', authMethod: 'password', note: 'test note', cli: true, web: false,
    hasPassword: true, hasPrivateKey: false, hasKeyPassphrase: false,
  });
  const legacy = itemOf(res.json, 'old-1').credentials;
  assert.equal(legacy.hasPrivateKey && legacy.hasKeyPassphrase, true);
  assert.equal(itemOf(res.json, 'app-1').credentials, null);
  assert.equal(res.json.agentKeys.length, 5);
  assert.ok(res.json.agentKeys.every((key) => !('hash' in key)));
  assert.ok(!res.text.includes(sha256(TOKENS.wildcard)));
});

withServer('other read endpoints contain no secrets', async ({ call }) => {
  await call('POST', '/api/backups/settings', { body: { smbServer: 'nas.test.invalid', smbShare: 'share', smbUsername: 'smb-user', smbPassword: 'TEST_SMB_9f2c' } });
  await call('POST', '/api/backups/run');
  for (const url of ['/api/data', '/api/backups/status', '/api/backups/list', '/api/agent-keys']) {
    const res = await call('GET', url);
    assert.equal(res.status, 200, url);
    assert.deepEqual(leaks(res.text), [], url);
  }
});

withServer('malformed JSON is not echoed in the answer or the log', async ({ call, log }) => {
  const res = await call('POST', '/api/data', { raw: '[TEST_PW_9f2c]' });
  assert.equal(res.status, 400);
  assert.deepEqual(leaks(res.text + log()), []);
});

// ── Agent keys ─────────────────────────────────────────────────────────────
withServer('keys can only be managed from a trusted source', async ({ call, db }) => {
  const body = { name: 'x', scopes: ['inventory:read', 'credentials:read'] };
  const before = JSON.stringify(db().agentKeys);
  for (const [method, url] of [['POST', '/api/agent-keys'], ['PATCH', '/api/agent-keys/reader'], ['DELETE', '/api/agent-keys/reader']]) {
    const res = await call(method, url, { body, from: FOREIGN });
    assert.equal(res.status, 403, method);
    assert.equal(res.json.reason, 'untrusted-source');
  }
  assert.equal(JSON.stringify(db().agentKeys), before);
  assert.equal((await call('GET', '/api/agent-keys', { from: FOREIGN })).status, 200);
  const created = await call('POST', '/api/agent-keys', { body });
  assert.equal(created.status, 200);
  assert.equal((await call('PATCH', `/api/agent-keys/${created.json.key.id}`, { body: { enabled: false } })).status, 200);
  assert.equal((await call('DELETE', `/api/agent-keys/${created.json.key.id}`)).json.removed, 1);
});

withServer('POST /api/data cannot change agent keys', async ({ call, db }) => {
  const before = db().agentKeys;
  const injected = [{ id: 'evil', name: 'evil', hash: sha256('evil'), scopes: ['*'], enabled: true, expiresAt: '2099-01-01T00:00:00.000Z' }];
  await call('POST', '/api/data', { body: { items: db().items, agentKeys: injected } });
  assert.deepEqual(db().agentKeys, before);
  await call('POST', '/api/data', { body: { items: db().items, agentKeys: [] } });
  assert.deepEqual(db().agentKeys, before);
  await call('POST', '/api/data', { body: db().items });
  assert.deepEqual(db().agentKeys, before);
  assert.equal((await call('GET', '/api/agent/inventory', { token: 'evil' })).status, 401);
});

// ── Saving ─────────────────────────────────────────────────────────────────
withServer('saving without secret fields keeps every stored secret', async (server) => {
  for (const credentials of [undefined, {}, { username: 'renamed' }, { password: '', privateKey: '', keyPassphrase: '' }, { password: null, hasPassword: false }]) {
    await saveCredentials(server, 'srv-1', credentials);
    assert.equal(server.stored('srv-1').password, SECRETS.password, JSON.stringify(credentials));
  }
  assert.equal(server.stored('srv-1').username, 'renamed');
  assert.equal(server.stored('key-1').privateKey, SECRETS.privateKey);
  assert.equal(server.stored('key-1').keyPassphrase, SECRETS.keyPassphrase);
  const legacy = server.stored('old-1');
  assert.equal(legacy.privateKey || legacy.sshPrivateKey, SECRETS.legacyKey);
  assert.ok(!('hasPassword' in server.stored('srv-1')));
});

withServer('legacy bare array keeps stored secrets too', async ({ call, stored }) => {
  const { items } = (await call('GET', '/api/data')).json;
  assert.equal((await call('POST', '/api/data', { body: items })).status, 200);
  assert.equal(stored('srv-1').password, SECRETS.password);
});

withServer('a new secret is stored but not returned', async (server) => {
  await saveCredentials(server, 'srv-1', { username: 'test-user', password: 'TEST_NEW_9f2c' });
  assert.equal(server.stored('srv-1').password, 'TEST_NEW_9f2c');
  assert.deepEqual(leaks((await server.call('GET', '/api/data')).text), []);
});

withServer('clear flags remove one secret, null removes all', async (server) => {
  await saveCredentials(server, 'key-1', { clearKeyPassphrase: true });
  assert.equal(server.stored('key-1').keyPassphrase, '');
  assert.equal(server.stored('key-1').privateKey, SECRETS.privateKey);
  await saveCredentials(server, 'srv-1', { clearPassword: true });
  assert.equal(server.stored('srv-1').password, '');
  assert.ok(!('clearPassword' in server.stored('srv-1')));
  await saveCredentials(server, 'old-1', { clearPrivateKey: true });
  assert.doesNotMatch(JSON.stringify(server.stored('old-1')), /TEST_LEGACY_KEY/);
  await saveCredentials(server, 'key-1', null);
  assert.equal(server.stored('key-1'), null);
});

withServer('agent writes follow the same rules', async ({ call, stored }) => {
  const put = async (token, change) => {
    const { items } = (await call('GET', '/api/agent/inventory', { token })).json;
    change(items);
    assert.equal((await call('PUT', '/api/agent/inventory', { token, body: { items } })).status, 200);
  };
  await put(TOKENS.writer, (items) => { items[0].name = 'Renamed'; items[0].credentials = { password: 'TEST_NEW_9f2c', clearPassword: true }; });
  assert.equal(stored('srv-1').password, SECRETS.password, 'credentials:write is required');
  assert.equal(stored('srv-1').username, 'test-user');
  await put(TOKENS.full, (items) => { items[0].credentials.username = 'agent'; });
  assert.equal(stored('srv-1').password, SECRETS.password);
  assert.equal(stored('srv-1').username, 'agent');
  await put(TOKENS.full, (items) => { items[0].credentials.password = 'TEST_NEW_9f2c'; items[1].credentials = null; });
  assert.equal(stored('srv-1').password, 'TEST_NEW_9f2c');
  assert.equal(stored('key-1'), null);
});

// ── SSH ────────────────────────────────────────────────────────────────────
withServer('ssh with itemId refuses hosts that do not belong to the item', async ({ call, fakeCalls }) => {
  for (const body of [{ host: '198.51.100.66' }, { portIp: '198.51.100.66' }, { host: '192.0.2.10', portIp: '198.51.100.66' }, { host: '192.0.2.11' }]) {
    const res = await call('POST', '/api/ssh/start', { body: { itemId: 'srv-1', ...body } });
    assert.equal(res.status, 400, JSON.stringify(body));
  }
  assert.equal((await call('POST', '/api/ssh/start', { body: { itemId: 'nope', host: '192.0.2.10' } })).status, 404);
  assert.deepEqual(fakeCalls(), []);
});

withServer('ssh with stored credentials needs a trusted source', async ({ call, fakeCalls, waitForFakeCall }) => {
  for (const itemId of ['srv-1', 'key-1']) {
    const res = await call('POST', '/api/ssh/start', { body: { itemId }, from: FOREIGN });
    assert.equal(res.status, 403);
    assert.equal(res.json.reason, 'untrusted-source');
  }
  assert.deepEqual(fakeCalls(), []);
  const typed = await call('POST', '/api/ssh/start', { body: { host: '192.0.2.10', username: 'me', password: 'typed' }, from: FOREIGN });
  assert.equal(typed.status, 200);
  assert.equal((await waitForFakeCall(1)).sshpass, 'typed');
});

withServer('ssh with itemId uses the stored credentials on the server', async ({ call, waitForFakeCall }) => {
  const res = await call('POST', '/api/ssh/start', { body: { itemId: 'srv-1' } });
  assert.equal(res.status, 200);
  assert.deepEqual(leaks(res.text), []);
  const first = await waitForFakeCall(1);
  assert.equal(first.command, 'sshpass');
  assert.equal(first.sshpass, SECRETS.password);
  assert.equal(first.args.at(-1), 'test-user@192.0.2.10');
  assert.deepEqual(leaks(JSON.stringify(first.args)), []);
  await call('POST', '/api/ssh/start', { body: { itemId: 'srv-1', portIp: '192.0.2.20' } });
  assert.equal((await waitForFakeCall(2)).args.at(-1), 'test-user@192.0.2.20');
  await call('POST', '/api/ssh/start', { body: { itemId: 'key-1' } });
  const key = await waitForFakeCall(3);
  assert.equal(key.command, 'ssh');
  assert.ok(key.args.includes('-i'));
});

withServer('ssh with typed credentials still works and never uses stored ones', async ({ call, waitForFakeCall }) => {
  await call('POST', '/api/ssh/start', { body: { host: '192.0.2.10', username: 'test-user' } });
  const plain = await waitForFakeCall(1);
  assert.equal(plain.command, 'ssh');
  assert.equal(plain.sshpass, '');
  await call('POST', '/api/ssh/start', { body: { host: '198.51.100.7', username: 'me', password: 'typed' } });
  assert.equal((await waitForFakeCall(2)).sshpass, 'typed');
});

// Writes need no login, so an address may have been changed by anybody. A
// stored password must not follow it to the new address.
withServer('a stored password is not sent to an address added after it was saved', async (server) => {
  const { call, waitForFakeCall } = server;
  await saveCredentials(server, 'srv-1', undefined, { ip: '198.51.100.66', networkPorts: [] });
  await saveCredentials(server, 'srv-1', undefined, { description: 'second save' });
  const res = await call('POST', '/api/ssh/start', { body: { itemId: 'srv-1' } });
  assert.equal(res.status, 200);
  const first = await waitForFakeCall(1);
  assert.equal(first.sshpass, '');
  assert.equal(first.command, 'ssh');
  assert.match(res.json.output, /password was not used/);
  await saveCredentials(server, 'srv-1', { password: 'TEST_NEW_9f2c' });
  await call('POST', '/api/ssh/start', { body: { itemId: 'srv-1' } });
  assert.equal((await waitForFakeCall(2)).sshpass, 'TEST_NEW_9f2c');
});

withServer('sending a password back unchanged does not approve a new address', async ({ call, stored }) => {
  const read = async () => (await call('GET', '/api/agent/inventory', { token: TOKENS.secretReader })).json.items;
  const items = await read();
  assert.ok(!JSON.stringify(items).includes('passwordHosts'));
  items[0].ip = '198.51.100.66';
  await call('PUT', '/api/agent/inventory', { token: TOKENS.full, body: { items } });
  await call('PUT', '/api/agent/inventory', { token: TOKENS.full, body: { items: await read() } });
  assert.deepEqual(stored('srv-1').passwordHosts, ['192.0.2.10', '192.0.2.20']);
});

withServer('the stored SMB password is only used for the server it was saved for', async ({ call, fakeCalls }) => {
  const cfg = { target: 'smb', smbServer: 'nas.test.invalid', smbShare: 'share', smbFolder: '', smbUsername: 'smb-user' };
  await call('POST', '/api/backups/settings', { body: { ...cfg, smbPassword: 'TEST_SMB_9f2c' } });
  assert.equal((await call('POST', '/api/backups/test-smb', { body: cfg })).status, 200);
  assert.match(fakeCalls()[0].auth, /TEST_SMB_9f2c/);
  const before = fakeCalls().length;
  assert.equal((await call('POST', '/api/backups/test-smb', { body: { ...cfg, smbServer: 'evil.test.invalid' } })).status, 400);
  await call('POST', '/api/backups/settings', { body: { ...cfg, smbServer: 'evil.test.invalid' } });
  assert.notEqual((await call('POST', '/api/backups/run')).status, 200);
  await call('GET', '/api/backups/status?refresh=1');
  assert.equal(fakeCalls().length, before);
  assert.equal((await call('GET', '/api/backups/status')).json.config.smbPasswordConfigured, false);
  await call('POST', '/api/backups/settings', { body: cfg });
  assert.equal((await call('GET', '/api/backups/status')).json.config.smbPasswordConfigured, true);
});

// ── Backups ────────────────────────────────────────────────────────────────
withServer('encrypted server backups still restore the secrets', async (server) => {
  const run = await server.call('POST', '/api/backups/run');
  assert.equal(run.status, 200);
  assert.deepEqual(leaks(require('node:fs').readFileSync(`${server.dataDir}/backups/${run.json.backup.file}`, 'utf8')), []);
  await server.call('POST', '/api/data', { body: { items: [] } });
  assert.equal(server.db().items.length, 0);
  assert.equal((await server.call('POST', '/api/backups/restore', { body: { target: 'local', id: run.json.backup.file } })).status, 200);
  assert.equal(server.stored('srv-1').password, SECRETS.password);
});
