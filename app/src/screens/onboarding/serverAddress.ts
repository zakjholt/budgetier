// Which addresses to try for a server address someone typed. With no
// http:// or https:// in front, https comes first. Plain http is tried too,
// but only for addresses on this network (a home server like
// 192.168.1.20:5006), so a password never goes unencrypted over the internet.

function hostOf(address: string): string {
  const rest = address.replace(/^[a-z]+:\/\//i, '');
  const authority = rest.split(/[/?#]/)[0] ?? '';
  const host = authority.replace(/^[^@]*@/, '');
  if (host.startsWith('[')) return host.slice(1, host.indexOf(']')).toLowerCase();
  return host.replace(/:\d+$/, '').toLowerCase();
}

export function isLocalAddress(address: string): boolean {
  const host = hostOf(address.trim());
  if (!host) return false;
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (/\.(local|lan|home|internal|home\.arpa)$/.test(host)) return true;
  // IPv6: loopback, unique local (fc00::/7) and link-local (fe80::/10).
  if (host.includes(':')) return host === '::1' || /^f[cd][0-9a-f]{2}:/.test(host) || /^fe[89ab][0-9a-f]:/.test(host);
  const ip = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ip) {
    const [a, b] = [Number(ip[1]), Number(ip[2])];
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  // A name with no dot, like "nas", only resolves on this network.
  return !host.includes('.');
}

export function addressesToTry(typed: string): string[] {
  const address = typed.trim().replace(/\/+$/, '');
  if (!address) return [];
  if (/^https?:\/\//i.test(address)) return [address];
  return isLocalAddress(address) ? [`https://${address}`, `http://${address}`] : [`https://${address}`];
}
