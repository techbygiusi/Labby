/*
 * IP helpers, ported 1:1 from Labby app/script.js (1.0.14) so the extension
 * groups and matches addresses exactly like the Labby IP view.
 * Keep in sync with: extractIPs, resourceNetworkPorts, ipInSubnet, toIPv4Int.
 */

export function toIPv4Int(ip) {
  const parts = String(ip).split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => Number.isNaN(part) || part < 0 || part > 255)) return null;
  return (((parts[0] << 24) >>> 0) + ((parts[1] << 16) >>> 0) + ((parts[2] << 8) >>> 0) + (parts[3] >>> 0)) >>> 0;
}

export function fromIPv4Int(n) {
  return [24, 16, 8, 0].map((shift) => (n >>> shift) & 255).join('.');
}

export function isIPv4(value) {
  return toIPv4Int(String(value || '').trim()) !== null;
}

export function parseSubnet(subnetCidr) {
  const [subnetIp, prefixRaw] = String(subnetCidr || '').split('/');
  const prefix = Number(prefixRaw);
  const base = toIPv4Int((subnetIp || '').trim());
  if (base === null || prefixRaw === undefined || Number.isNaN(prefix) || prefix < 0 || prefix > 32) return null;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const network = (base & mask) >>> 0;
  const broadcast = (network | (~mask >>> 0)) >>> 0;
  return { prefix, mask, network, broadcast };
}

export function ipInSubnet(ipWithMask, subnetCidr) {
  const ipInt = toIPv4Int(String(ipWithMask).split('/')[0].trim());
  const net = parseSubnet(subnetCidr);
  if (ipInt === null || !net) return false;
  return ((ipInt & net.mask) >>> 0) === net.network;
}

const RESOURCE_TYPES = ['hardware', 'vm', 'lxc'];

export function resourceNetworkPorts(item) {
  if (!item || !RESOURCE_TYPES.includes(item.type)) return [];
  const primary = String(item.ip || '').trim();
  const list = Array.isArray(item.networkPorts)
    ? item.networkPorts.slice(0, 64).map((port) => ({ ip: String(port?.ip || '').trim(), speed: String(port?.speed || '') }))
    : [];
  if (!list.length) return [{ ip: primary, speed: '' }];
  list[0].ip = primary || list[0].ip;
  return list;
}

export function extractIPs(item) {
  const ips = [];
  if (RESOURCE_TYPES.includes(item.type)) {
    resourceNetworkPorts(item).forEach((networkPort, index) => {
      const addr = String(networkPort.ip || '').split('/')[0].trim();
      if (addr) ips.push({ addr, port: null, item, networkPortIndex: index, speed: networkPort.speed || '' });
    });
  } else if (item.ip) {
    ips.push({ addr: String(item.ip).split('/')[0].trim(), port: null, item });
  }
  if (item.type === 'app' && item.ipPort) {
    const parts = String(item.ipPort).split(':');
    const host = parts[0].trim();
    const port = parts[1] ? parts[1].trim() : null;
    if (host) ips.push({ addr: host, port, item });
  }
  return ips;
}

export function networkPortSpeedLabel(value) {
  return ({ '1g': '1 Gbit', '2.5g': '2.5 Gbit', '5g': '5 Gbit', '10g': '10 Gbit' })[String(value || '').toLowerCase()] || '';
}

export function hardwareTypeLabel(kind) {
  return {
    server: 'Server', hypervisor: 'Hypervisor', nas: 'NAS', backup: 'Backup', pc: 'PC', ups: 'UPS',
    iot: 'IoT Device', 'router-gateway': 'Router / Gateway', switch: 'Switch', 'access-point': 'Access Point',
  }[kind] || 'Server';
}

export function labelSingle(type) {
  return ({ hardware: 'Hardware', 'network-device': 'Network Device', vm: 'VM', lxc: 'LXC', app: 'App', network: 'Network' })[type] || type;
}

export function typeLabel(item) {
  return item.type === 'hardware' ? hardwareTypeLabel(item.hardwareKind) : labelSingle(item.type);
}

/** All IP entries of the inventory, same rules as Labby's IP view. */
export function collectIPs(items) {
  const all = [];
  (items || []).forEach((item) => extractIPs(item).forEach((entry) => all.push(entry)));
  return all;
}

/** Same filter as Labby renderIPInto(): address, port, name, "port N", speed. */
export function matchesQuery(entry, query) {
  if (!query) return true;
  const portLabel = Number.isInteger(entry.networkPortIndex) ? `port ${entry.networkPortIndex + 1}` : '';
  const speedLabel = networkPortSpeedLabel(entry.speed).toLowerCase();
  return entry.addr.includes(query)
    || (entry.port && entry.port.includes(query))
    || String(entry.item.name || '').toLowerCase().includes(query)
    || portLabel.includes(query)
    || speedLabel.includes(query);
}

/** Group entries by Labby network (subnet), sorted numerically like Labby. */
export function groupBySubnet(entries, networks) {
  const bySubnet = new Map();
  const unmatched = [];
  entries.forEach((entry) => {
    const net = networks.find((n) => ipInSubnet(entry.addr, n.subnet));
    if (net) {
      if (!bySubnet.has(net.id)) bySubnet.set(net.id, { net, entries: [] });
      bySubnet.get(net.id).entries.push(entry);
    } else {
      unmatched.push(entry);
    }
  });
  const sortFn = (a, b) => (toIPv4Int(a.addr) || 0) - (toIPv4Int(b.addr) || 0);
  const groups = [...bySubnet.values()];
  groups.forEach((g) => g.entries.sort(sortFn));
  unmatched.sort(sortFn);
  return { groups, unmatched };
}

/**
 * Extension extra: free addresses in a subnet. Skips network, broadcast,
 * gateway and every address Labby knows about. Limited to /16 or smaller.
 */
export function freeIPs(network, allEntries, limit = 3) {
  const net = parseSubnet(network.subnet);
  if (!net || net.prefix < 16) return { free: [], total: 0, used: 0 };
  const used = new Set();
  allEntries.forEach((e) => {
    const n = toIPv4Int(e.addr);
    if (n !== null && n >= net.network && n <= net.broadcast) used.add(n);
  });
  const gw = toIPv4Int(String(network.gateway || '').split('/')[0].trim());
  const reserved = new Set(used);
  if (gw !== null) reserved.add(gw);
  const first = net.prefix >= 31 ? net.network : net.network + 1;
  const last = net.prefix >= 31 ? net.broadcast : net.broadcast - 1;
  const free = [];
  for (let n = first; n <= last && free.length < limit; n++) {
    if (!reserved.has(n)) free.push(fromIPv4Int(n));
  }
  const total = Math.max(0, last - first + 1);
  return { free, total, used: reserved.size };
}
