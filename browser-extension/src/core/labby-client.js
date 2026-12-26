/*
 * Labby Agent API client.
 *
 * Uses only the scoped Agent API (Bearer key created in Labby > Config >
 * Agent API). Never /api/data, so the extension
 * gets exactly the rights its key allows:
 *   inventory:read  -> GET  /api/agent/inventory   (required)
 *   ping:run        -> POST /api/agent/ping        (optional)
 *   status:read     -> GET  /api/agent/status      (optional)
 *
 * The inventory is cached in chrome.storage.session (memory only, cleared
 * when the browser closes) and reduced to the fields modules need. Credentials
 * are never cached, even if the key has credentials:read.
 *
 * Labby 1.0.16+ sends stored secrets only to trusted networks or through
 * Cloudflare Access. Requests therefore include cookies, so a Cloudflare Access
 * sign-in in this browser also covers the extension.
 */

import { getSettings, isConfigured } from './settings.js';

const CACHE_KEY = 'labby-inventory-cache';
const CACHE_TTL_MS = 60 * 1000;

export class LabbyApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
}

const ACCESS_HINT = 'If Labby is behind Cloudflare Access, open it in a tab and sign in first.';

/** Secrets of a resource and the flags Labby 1.0.16+ uses for them. */
export const SECRET_FIELDS = [
  { name: 'password', flag: 'hasPassword', clear: 'clearPassword' },
  { name: 'privateKey', flag: 'hasPrivateKey', clear: 'clearPrivateKey' },
  { name: 'keyPassphrase', flag: 'hasKeyPassphrase', clear: 'clearKeyPassphrase' },
];

const ITEM_FIELDS = ['id', 'name', 'type', 'hardwareKind', 'ip', 'networkPorts', 'ipPort', 'webUrl',
  'subnet', 'gateway', 'networkColor', 'parentId', 'locationId', 'tags', 'notes'];

function slimItem(item) {
  const out = {};
  ITEM_FIELDS.forEach((key) => { if (item[key] !== undefined) out[key] = item[key]; });
  if (Array.isArray(out.networkPorts)) out.networkPorts = out.networkPorts.map((p) => ({ ip: p?.ip || '', speed: p?.speed || '' }));
  return out;
}

export class LabbyClient {
  constructor({ baseUrl, token }) {
    this.baseUrl = baseUrl;
    this.token = token;
  }

  static async fromSettings() {
    const settings = await getSettings();
    if (!isConfigured(settings)) return null;
    return new LabbyClient(settings);
  }

  async request(path, { method = 'GET', body, timeoutMs = 8000 } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        credentials: 'include',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${this.token}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (err) {
      throw new LabbyApiError(err.name === 'AbortError' ? 'Labby did not answer in time.' : `Labby is not reachable. ${ACCESS_HINT}`);
    } finally {
      clearTimeout(timer);
    }
    let json = null;
    try { json = await res.json(); } catch { /* non-JSON answer */ }
    if (!res.ok) {
      const msg = json?.error || `Labby answered with HTTP ${res.status}.`;
      throw new LabbyApiError(msg, res.status);
    }
    if (json === null) throw new LabbyApiError(`Unexpected answer. Is this the Labby URL? ${ACCESS_HINT}`);
    return json;
  }

  async fetchInventory() {
    const json = await this.request('/api/agent/inventory');
    const items = Array.isArray(json.items) ? json.items.map(slimItem) : [];
    const snapshot = {
      baseUrl: this.baseUrl,
      fetchedAt: Date.now(),
      items,
      agentStatus: json.agentStatus && typeof json.agentStatus === 'object' ? json.agentStatus : {},
      // Only the flag is cached, never the credential data itself.
      credentials: json.credentials === 'included' ? 'included' : 'excluded',
      credentialsReason: json.credentialsReason || null,
    };
    await chrome.storage.session.set({ [CACHE_KEY]: snapshot });
    return snapshot;
  }

  /** Cached inventory; refreshes when older than the TTL or forced. */
  async getInventory({ force = false } = {}) {
    if (!force) {
      const { [CACHE_KEY]: cached } = await chrome.storage.session.get(CACHE_KEY);
      if (cached && cached.baseUrl === this.baseUrl && Date.now() - cached.fetchedAt < CACHE_TTL_MS) return cached;
    }
    return this.fetchInventory();
  }

  /**
   * Full, uncached inventory incl. credentials (needs credentials:read).
   * Result lives only in the caller's memory and is never stored.
   */
  async fetchFull() {
    return this.request('/api/agent/inventory');
  }

  /**
   * Change one item's credentials. Needs inventory:read, inventory:write and
   * credentials:write, but no read access to secrets: Labby 1.0.16+ keeps every
   * secret that is missing or empty. Removing one needs its clear flag,
   * credentials = null removes all.
   */
  async saveCredentials(itemId, credentials) {
    const fresh = await this.fetchFull();
    const items = Array.isArray(fresh.items) ? fresh.items : [];
    if (!items.some((entry) => entry.id === itemId)) throw new LabbyApiError('This resource no longer exists in Labby.', 404);
    const mergesFields = 'credentialsReason' in fresh;
    if (!mergesFields && fresh.credentials !== 'included') {
      // Older versions replace everything, so writing without reading would
      // wipe every other stored credential.
      throw new LabbyApiError('This Labby version needs credentials:read to change credentials safely.', 403);
    }
    const next = items.map((item) => {
      if (item.id === itemId) return { ...item, credentials };
      if (!mergesFields) return item;
      const { credentials: untouched, ...rest } = item;
      return rest;
    });
    await this.request('/api/agent/inventory', { method: 'PUT', body: { items: next } });
    await clearInventoryCache();
  }

  /** Needs scope ping:run. Returns 'online' | 'offline'. */
  async ping(ip) {
    const json = await this.request('/api/agent/ping', { method: 'POST', body: { ip }, timeoutMs: 8000 });
    return json.status;
  }
}

export async function readCachedInventory() {
  const { [CACHE_KEY]: cached } = await chrome.storage.session.get(CACHE_KEY);
  return cached || null;
}

export async function clearInventoryCache() {
  await chrome.storage.session.remove(CACHE_KEY);
}
