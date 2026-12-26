/*
 * Decides whether a request comes from a trusted source. Only then may the
 * Agent API hand out stored secrets. Everything here fails closed: missing or
 * invalid configuration, headers or tokens mean "not trusted".
 *
 *   LABBY_TRUSTED_NETWORKS       CIDRs of trusted clients, empty by default
 *   LABBY_TRUSTED_PROXIES        CIDRs of own reverse proxies (X-Forwarded-For)
 *   LABBY_CF_ACCESS_TEAM_DOMAIN  e.g. myteam.cloudflareaccess.com
 *   LABBY_CF_ACCESS_AUD          Application Audience Tag
 */

const crypto = require('crypto');
const net = require('net');

const CLOUDFLARE_HEADERS = ['Cf-Connecting-IP', 'Cf-Ray', 'Cf-Access-Jwt-Assertion'];
const CLOCK_TOLERANCE_S = 60;
const JWKS_MAX_AGE_MS = 60 * 60 * 1000;
const JWKS_MAX_STALE_MS = 24 * 60 * 60 * 1000;
const JWKS_RETRY_MS = 60 * 1000;
const JWKS_TIMEOUT_MS = 5000;
const MAX_TOKEN_LENGTH = 16 * 1024;

/** { address, family } with IPv4-mapped IPv6 turned into IPv4, or null. */
function parseIp(value) {
  const text = String(value || '').trim().replace(/%.*$/, '');
  if (net.isIPv4(text)) return { address: text, family: 'ipv4' };
  if (!net.isIPv6(text)) return null;
  // Expand first: ::ffff:10.0.0.1 and ::ffff:a00:1 are the same address.
  const withHex = text.replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_, a, b, c, d) => `${((+a << 8) | +b).toString(16)}:${((+c << 8) | +d).toString(16)}`);
  const [head, tail] = withHex.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  const numbers = groups.map((group) => parseInt(group, 16));
  if (numbers.slice(0, 5).every((n) => n === 0) && numbers[5] === 0xffff) {
    return { address: [numbers[6] >> 8, numbers[6] & 255, numbers[7] >> 8, numbers[7] & 255].join('.'), family: 'ipv4', mapped: true };
  }
  return { address: text, family: 'ipv6' };
}

function parseNetworks(value, name, warn) {
  const list = new net.BlockList();
  String(value || '').split(',').map((entry) => entry.trim()).filter(Boolean).forEach((entry) => {
    const [, address, prefixText] = entry.match(/^([^/]+)(?:\/(\d{1,3}))?$/) || [];
    const ip = parseIp(address);
    const written = ip?.mapped ? 128 : ip?.family === 'ipv6' ? 128 : 32;
    const prefix = (prefixText === undefined ? written : Number(prefixText)) - (ip?.mapped ? 96 : 0);
    if (!ip || prefix < 0 || prefix > (ip.family === 'ipv4' ? 32 : 128)) {
      warn(`${name}: "${entry}" is not a valid network and is ignored.`);
      return;
    }
    if (prefix === 0) warn(`${name}: "${entry}" covers every address.`);
    list.addSubnet(ip.address, prefix, ip.family);
  });
  return { has: (ip) => Boolean(ip) && list.check(ip.address, ip.family) };
}

function decodePart(part) {
  if (!/^[A-Za-z0-9_-]+$/.test(part || '')) throw new Error('bad token');
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

/** Cloudflare Access signing keys: cached, refreshed on rotation. */
function createKeyStore(url, warn) {
  let keys = new Map();
  let fetchedAt = 0;
  let triedAt = 0;
  let pending = null;

  async function refresh() {
    triedAt = Date.now();
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(JWKS_TIMEOUT_MS), redirect: 'error' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      const next = new Map();
      (Array.isArray(body?.keys) ? body.keys : []).forEach((jwk) => {
        if (jwk?.kty !== 'RSA' || typeof jwk.kid !== 'string') return;
        try { next.set(jwk.kid, crypto.createPublicKey({ key: jwk, format: 'jwk' })); } catch {}
      });
      if (!next.size) throw new Error('no usable keys');
      keys = next;
      fetchedAt = Date.now();
    } catch (err) {
      warn(`Could not load the Cloudflare Access keys: ${err.message}`);
    }
  }

  return async function getKey(kid) {
    const age = Date.now() - fetchedAt;
    // An unknown kid can mean rotation. The retry limit keeps made-up tokens
    // from triggering a request each.
    if ((!keys.has(kid) || age > JWKS_MAX_AGE_MS) && (pending || Date.now() - triedAt > JWKS_RETRY_MS)) {
      pending = pending || refresh().finally(() => { pending = null; });
      await pending;
    }
    return Date.now() - fetchedAt < JWKS_MAX_STALE_MS ? keys.get(kid) : undefined;
  };
}

function createTrustedSource(env = process.env, warn = (message) => console.warn(`Labby: ${message}`)) {
  const networks = parseNetworks(env.LABBY_TRUSTED_NETWORKS, 'LABBY_TRUSTED_NETWORKS', warn);
  const proxies = parseNetworks(env.LABBY_TRUSTED_PROXIES, 'LABBY_TRUSTED_PROXIES', warn);
  const teamDomain = String(env.LABBY_CF_ACCESS_TEAM_DOMAIN || '').trim().toLowerCase().replace(/^https:\/\//, '').replace(/\/+$/, '');
  const audience = String(env.LABBY_CF_ACCESS_AUD || '').trim();
  const domainValid = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(teamDomain);
  if (Boolean(teamDomain) !== Boolean(audience) || (teamDomain && !domainValid)) {
    warn('Cloudflare Access is off: LABBY_CF_ACCESS_TEAM_DOMAIN and LABBY_CF_ACCESS_AUD must both be set and valid.');
  }
  const issuer = domainValid && audience ? `https://${teamDomain}` : '';
  const getKey = issuer ? createKeyStore(`${issuer}/cdn-cgi/access/certs`, warn) : null;

  /** Identity of a valid Cloudflare Access token, or null. */
  async function verifyAccessToken(token) {
    if (!getKey || !token || token.length > MAX_TOKEN_LENGTH) return null;
    try {
      const parts = token.split('.');
      if (parts.length !== 3) return null;
      const header = decodePart(parts[0]);
      if (header.alg !== 'RS256' || typeof header.kid !== 'string') return null;
      const claims = decodePart(parts[1]);
      const now = Date.now() / 1000;
      if (claims.iss !== issuer || ![].concat(claims.aud).includes(audience)) return null;
      if (typeof claims.exp !== 'number' || claims.exp + CLOCK_TOLERANCE_S <= now) return null;
      if (claims.nbf !== undefined && !(claims.nbf - CLOCK_TOLERANCE_S <= now)) return null;
      const key = await getKey(header.kid);
      if (!key || !/^[A-Za-z0-9_-]+$/.test(parts[2])) return null;
      const signed = Buffer.from(`${parts[0]}.${parts[1]}`);
      if (!crypto.verify('RSA-SHA256', signed, key, Buffer.from(parts[2], 'base64url'))) return null;
      return String(claims.email || claims.common_name || claims.sub || 'unknown');
    } catch {
      return null;
    }
  }

  /**
   * Address of the direct connection to Labby. The bundled nginx connects over
   * loopback and always overwrites X-Real-IP with the address it sees.
   */
  function connectionIp(req) {
    const socketIp = parseIp(req.socket.remoteAddress);
    const loopback = socketIp && (socketIp.address === '::1' || socketIp.address.startsWith('127.'));
    return (loopback && parseIp(req.get('X-Real-IP'))) || socketIp;
  }

  /** The client behind own proxies, or null if it cannot be determined. */
  function clientIp(req) {
    const connection = connectionIp(req);
    if (!proxies.has(connection)) return connection;
    const chain = String(req.get('X-Forwarded-For') || '').split(',');
    for (let i = chain.length - 1; i >= 0; i -= 1) {
      const ip = parseIp(chain[i]);
      if (!ip) return null;
      if (!proxies.has(ip)) return ip;
    }
    return null;
  }

  /** @returns {Promise<{trusted: boolean, via: 'network'|'cloudflare-access'|null, identity: string}>} */
  return async function getTrustedSource(req) {
    const accessIdentity = await verifyAccessToken(req.get('Cf-Access-Jwt-Assertion'));
    if (accessIdentity) return { trusted: true, via: 'cloudflare-access', identity: accessIdentity };
    const ip = clientIp(req);
    const identity = ip?.address || 'unknown';
    // cloudflared usually runs in the LAN and would make internet requests look
    // local. A client can only lose trust by sending these headers itself.
    const viaCloudflare = CLOUDFLARE_HEADERS.some((name) => req.get(name) !== undefined);
    if (!viaCloudflare && networks.has(ip)) return { trusted: true, via: 'network', identity };
    return { trusted: false, via: null, identity };
  };
}

module.exports = { createTrustedSource };
