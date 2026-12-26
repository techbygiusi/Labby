// Starts the real server on a throwaway data folder. ssh and sshpass are
// replaced by a script that only records how it was called. Every secret in
// here is a made-up test value.
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const SECRETS = {
  password: 'TEST_PW_9f2c',
  privateKey: '-----BEGIN TEST PRIVATE KEY-----\nTEST_KEY_9f2c\n-----END TEST PRIVATE KEY-----',
  keyPassphrase: 'TEST_PHRASE_9f2c',
  legacyKey: '-----BEGIN TEST PRIVATE KEY-----\nTEST_LEGACY_KEY_9f2c\n-----END TEST PRIVATE KEY-----',
  legacyPassphrase: 'TEST_LEGACY_PHRASE_9f2c',
};
const MARKERS = ['TEST_PW_9f2c', 'TEST_KEY_9f2c', 'TEST_PHRASE_9f2c', 'TEST_LEGACY_KEY_9f2c', 'TEST_LEGACY_PHRASE_9f2c', 'TEST_NEW_9f2c', 'TEST_SMB_9f2c'];
const LAN = '10.10.20.5';
const FOREIGN = '203.0.113.9';
const CF = { team: 'test-team.cloudflareaccess.com', aud: 'test-audience-tag' };
const TRUST_ENV = {
  LABBY_TRUSTED_NETWORKS: '10.10.20.0/24, fd00:1::/64',
  LABBY_TRUSTED_PROXIES: '10.10.30.2',
  LABBY_CF_ACCESS_TEAM_DOMAIN: CF.team,
  LABBY_CF_ACCESS_AUD: CF.aud,
};
const TOKENS = { wildcard: 'labby_test_wildcard', secretReader: 'labby_test_secretreader', reader: 'labby_test_reader', writer: 'labby_test_writer', full: 'labby_test_full' };
const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

const agentKey = (id, scopes) => ({
  id, name: id, prefix: TOKENS[id].slice(0, 12), hash: sha256(TOKENS[id]), scopes,
  enabled: true, createdAt: '2026-01-01T00:00:00.000Z', expiresAt: '2099-01-01T00:00:00.000Z', lastUsed: '',
});

function seed() {
  return {
    items: [
      {
        id: 'srv-1', name: 'Test server', type: 'hardware', ip: '192.0.2.10/24', networkPorts: [{ ip: '192.0.2.10' }, { ip: '192.0.2.20' }],
        credentials: { username: 'test-user', password: SECRETS.password, privateKey: '', keyPassphrase: '', authMethod: 'password', note: 'test note', cli: true, web: false },
      },
      {
        id: 'key-1', name: 'Key server', type: 'vm', ip: '192.0.2.11',
        credentials: { username: 'key-user', password: '', privateKey: SECRETS.privateKey, keyPassphrase: SECRETS.keyPassphrase, authMethod: 'key', note: '', cli: true, web: false },
      },
      { id: 'old-1', name: 'Legacy VM', type: 'vm', ip: '192.0.2.12', credentials: { sshPrivateKey: SECRETS.legacyKey, sshKeyPassphrase: SECRETS.legacyPassphrase, accessCli: true } },
      { id: 'app-1', name: 'Plain app', type: 'app', ipPort: '192.0.2.13:8443', credentials: null },
    ],
    locations: [], racks: [],
    agentKeys: [
      agentKey('wildcard', ['*']),
      agentKey('secretReader', ['inventory:read', 'credentials:read']),
      agentKey('reader', ['inventory:read']),
      agentKey('writer', ['inventory:read', 'inventory:write']),
      agentKey('full', ['inventory:read', 'inventory:write', 'credentials:write']),
    ],
    agentStatus: {}, commandSnippets: [],
    backupConfig: { target: 'local', smbServer: 'nas.test.invalid', smbShare: 'share', smbUsername: 'smb-user' },
    backupLogs: [],
  };
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}

function installFakeCommands(dir) {
  const bin = path.join(dir, 'fake-bin');
  const record = path.join(dir, 'fake-calls.jsonl');
  fs.mkdirSync(bin);
  const script = `#!${process.execPath}
const fs = require('fs');
const args = process.argv.slice(2);
const auth = args[args.indexOf('-A') + 1];
fs.appendFileSync(${JSON.stringify(record)}, JSON.stringify({
  command: require('path').basename(process.argv[1]), args, sshpass: process.env.SSHPASS || '',
  auth: args.includes('-A') ? fs.readFileSync(auth, 'utf8') : '',
}) + '\\n');
console.log('fake session');
if (!args.includes('-A')) setTimeout(() => {}, 1500);
`;
  ['ssh', 'sshpass', 'smbclient'].forEach((name) => fs.writeFileSync(path.join(bin, name), script, { mode: 0o755 }));
  return { bin, calls: () => { try { return fs.readFileSync(record, 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } } };
}

async function startServer({ data = seed(), env = TRUST_ENV, jwks = { keys: [] } } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'labby-test-'));
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(dataDir);
  const dbPath = path.join(dataDir, 'labby.json');
  fs.writeFileSync(dbPath, JSON.stringify(data));
  const fake = installFakeCommands(dir);
  const port = await freePort();
  // Cloudflare is not contacted: fetch in the server answers from this file.
  const jwksPath = path.join(dir, 'jwks.json');
  const jwksCalls = path.join(dir, 'jwks-calls');
  fs.writeFileSync(jwksPath, JSON.stringify(jwks));
  fs.writeFileSync(path.join(dir, 'fake-fetch.js'), `const fs = require('fs');
globalThis.fetch = async (url) => {
  fs.appendFileSync(${JSON.stringify(jwksCalls)}, url + '\\n');
  return new Response(fs.readFileSync(${JSON.stringify(jwksPath)}));
};`);
  const proc = spawn(process.execPath, ['--require', path.join(dir, 'fake-fetch.js'), path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, ...env, PATH: `${fake.bin}:${process.env.PATH}`, DATA_DIR: dataDir, LABBY_BACKEND_PORT: String(port), NODE_ENV: 'production' },
  });
  let log = '';
  proc.stdout.on('data', (chunk) => { log += chunk; });
  proc.stderr.on('data', (chunk) => { log += chunk; });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i += 1) {
    try { await fetch(`${base}/api/health`); break; }
    catch {
      if (i > 100 || proc.exitCode !== null) throw new Error(`Server did not start: ${log}`);
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  // Like the bundled nginx: loopback connection plus X-Real-IP with the client.
  async function call(method, url, { body, raw, token, from = LAN, headers = {} } = {}) {
    const res = await fetch(base + url, {
      method,
      headers: { ...(body !== undefined || raw ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(from ? { 'X-Real-IP': from } : {}), ...headers },
      body: raw || (body === undefined ? undefined : JSON.stringify(body)),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, headers: res.headers, text, json };
  }

  return {
    call, dataDir, port,
    setJwks: (value) => fs.writeFileSync(jwksPath, JSON.stringify(value)),
    jwksCalls: () => { try { return fs.readFileSync(jwksCalls, 'utf8').trim().split('\n'); } catch { return []; } },
    log: () => log,
    db: () => JSON.parse(fs.readFileSync(dbPath, 'utf8')),
    stored: (id) => JSON.parse(fs.readFileSync(dbPath, 'utf8')).items.find((item) => item.id === id)?.credentials,
    fakeCalls: fake.calls,
    async waitForFakeCall(count = 1) {
      for (let i = 0; i < 60; i += 1) {
        if (fake.calls().length >= count) return fake.calls()[count - 1];
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error('ssh was not started');
    },
    async stop() {
      if (proc.exitCode === null) {
        const closed = new Promise((r) => proc.once('close', r));
        proc.kill();
        await closed;
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Test secrets that appear in a text. */
const leaks = (text) => MARKERS.filter((marker) => text.includes(marker));

module.exports = { LAN, FOREIGN, CF, SECRETS, TOKENS, startServer, seed, leaks, sha256 };
