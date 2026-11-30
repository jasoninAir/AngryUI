import { describe, expect, it } from 'vitest';
import type { NetworkInterfaceInfo } from 'node:os';
import { isPrivateLan, isTailscaleAddress, rankAccessibleAddresses } from '../src/platform/networkAddresses.js';

function iface(address: string, internal = false): NetworkInterfaceInfo {
  return {
    address,
    netmask: '255.255.255.0',
    family: 'IPv4',
    mac: '00:00:00:00:00:00',
    internal,
    cidr: `${address}/24`,
  } as NetworkInterfaceInfo;
}

describe('isPrivateLan', () => {
  it('recognises the RFC 1918 ranges', () => {
    expect(isPrivateLan('192.168.1.10')).toBe(true);
    expect(isPrivateLan('10.0.0.5')).toBe(true);
    expect(isPrivateLan('172.16.0.1')).toBe(true);
    expect(isPrivateLan('172.31.255.254')).toBe(true);
  });

  it('rejects public and out-of-range addresses', () => {
    expect(isPrivateLan('172.32.0.1')).toBe(false);
    expect(isPrivateLan('8.8.8.8')).toBe(false);
    expect(isPrivateLan('100.101.102.103')).toBe(false);
  });
});

describe('isTailscaleAddress', () => {
  it('recognises the 100.64/10 range', () => {
    expect(isTailscaleAddress('100.64.0.1')).toBe(true);
    expect(isTailscaleAddress('100.127.255.254')).toBe(true);
  });

  it('rejects neighbouring ranges', () => {
    expect(isTailscaleAddress('100.63.0.1')).toBe(false);
    expect(isTailscaleAddress('100.128.0.1')).toBe(false);
    expect(isTailscaleAddress('192.168.1.1')).toBe(false);
  });
});

describe('rankAccessibleAddresses', () => {
  it('puts LAN first, then Tailscale, then the rest', () => {
    const ranked = rankAccessibleAddresses({
      en0: [iface('8.8.4.4')],
      utun3: [iface('100.101.102.103')],
      en1: [iface('192.168.1.42')],
    });

    expect(ranked).toEqual(['192.168.1.42', '100.101.102.103', '8.8.4.4']);
  });

  it('keeps Tailscale even though it is a utun interface', () => {
    // Filtering by name would hide the one address a remote phone needs.
    expect(rankAccessibleAddresses({ utun3: [iface('100.101.102.103')] })).toEqual([
      '100.101.102.103',
    ]);
  });

  it('drops link-local, internal and virtual adapters', () => {
    const ranked = rankAccessibleAddresses({
      en0: [iface('169.254.11.22')],
      lo0: [iface('127.0.0.1', true)],
      'vEthernet (WSL)': [iface('172.20.0.1')],
      en1: [iface('192.168.1.5')],
    });

    expect(ranked).toEqual(['192.168.1.5']);
  });

  it('does not repeat an address', () => {
    const ranked = rankAccessibleAddresses({
      en0: [iface('192.168.1.5')],
      en1: [iface('192.168.1.5')],
    });
    expect(ranked).toEqual(['192.168.1.5']);
  });
});