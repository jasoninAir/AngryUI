import type * as os from 'node:os';

/**
 * Adapters that never carry the address a phone should dial: they belong to
 * WSL, Hyper-V, Docker or a VM host on this machine.
 *
 * VPN interfaces (`utun*`, `tun*`) are deliberately not listed: Tailscale uses
 * `utun*` on macOS, and its address is exactly what a remote phone wants.
 */
const VIRTUAL_ADAPTER = /vEthernet|WSL|Hyper-V|VirtualBox|VMware|docker|veth|^br-/i;

/** True for the RFC 1918 private ranges. */
export function isPrivateLan(address: string): boolean {
  if (address.startsWith('10.')) return true;
  if (address.startsWith('192.168.')) return true;
  const [first, second] = address.split('.').map(Number);
  return first === 172 && second !== undefined && second >= 16 && second <= 31;
}

/** True for 100.64.0.0/10, the carrier-grade NAT range Tailscale uses. */
export function isTailscaleAddress(address: string): boolean {
  if (!address.startsWith('100.')) return false;
  const second = Number(address.split('.')[1]);
  return Number.isFinite(second) && second >= 64 && second <= 127;
}

/**
 * Orders the host's IPv4 addresses so the useful ones come first: LAN, then
 * Tailscale, then everything else, with link-local and virtual adapters
 * dropped.
 */
export function rankAccessibleAddresses(
  nets: NodeJS.Dict<os.NetworkInterfaceInfo[]>,
): string[] {
  const lan: string[] = [];
  const tailscale: string[] = [];
  const other: string[] = [];

  for (const [name, entries] of Object.entries(nets)) {
    if (!entries) continue;
    if (VIRTUAL_ADAPTER.test(name)) continue;
    for (const iface of entries) {
      if (iface.family !== 'IPv4' || iface.internal) continue;
      if (iface.address.startsWith('169.254.')) continue;
      (isTailscaleAddress(iface.address)
        ? tailscale
        : isPrivateLan(iface.address)
          ? lan
          : other
      ).push(iface.address);
    }
  }

  return [...new Set([...lan, ...tailscale, ...other])];
}
