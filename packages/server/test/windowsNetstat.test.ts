import { describe, expect, it } from 'vitest';
import {
  findListeningPidsInNetstat,
  parseNetstatRows,
  parseTasklistName,
} from '../src/platform/windowsNetstat.js';

const NETSTAT = `
Active Connections

  Proto  Local Address          Foreign Address        State           PID
  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1024
  TCP    0.0.0.0:8787           0.0.0.0:0              LISTENING       5678
  TCP    192.168.1.10:52004     93.184.216.34:443      ESTABLISHED    9012
  TCP    127.0.0.1:49670        127.0.0.1:49671        ESTABLISHED    4321
  UDP    0.0.0.0:500            *:*                                    2222
`;

describe('parseNetstatRows', () => {
  it('reads the TCP rows with their pid', () => {
    const rows = parseNetstatRows(NETSTAT);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toEqual({
      protocol: 'TCP',
      localAddress: '0.0.0.0:135',
      foreignAddress: '0.0.0.0:0',
      pid: 1024,
    });
  });

  it('ignores the UDP rows', () => {
    expect(parseNetstatRows(NETSTAT).some((row) => row.protocol === 'UDP')).toBe(false);
  });
});

describe('findListeningPidsInNetstat', () => {
  it('finds the pid listening on a port', () => {
    expect(findListeningPidsInNetstat(NETSTAT, 8787)).toEqual([5678]);
  });

  it('does not confuse an established connection with a listener', () => {
    // The local port is the same but the socket has a peer.
    expect(findListeningPidsInNetstat(NETSTAT, 52004)).toEqual([]);
  });

  it('returns nothing for a free port', () => {
    expect(findListeningPidsInNetstat(NETSTAT, 9999)).toEqual([]);
  });

  it('works on a localised state column', () => {
    // German Windows prints "ABHÖREND" instead of "LISTENING".
    const german = `
  TCP    0.0.0.0:8787           0.0.0.0:0              ABHÖREND       5678
`;
    expect(findListeningPidsInNetstat(german, 8787)).toEqual([5678]);
  });
});

describe('parseTasklistName', () => {
  it('reads the image name from the CSV row', () => {
    const output = '"node.exe","1234","Console","1","25,000 K"\r\n';
    expect(parseTasklistName(output)).toBe('node.exe');
  });

  it('returns nothing when the process is gone', () => {
    expect(parseTasklistName('INFO: No tasks are running which match the specified criteria.')).toBeNull();
    expect(parseTasklistName('')).toBeNull();
  });
});
