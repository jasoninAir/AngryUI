import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { McpRegistry, parseMcpServers } from '../src/mcp/mcpRegistry.js';

describe('parseMcpServers', () => {
  it('reads a stdio server as its command line', () => {
    expect(
      parseMcpServers({
        mcpServers: { codegraph: { command: '/usr/local/bin/codegraph', args: ['serve', '--mcp'] } },
      }),
    ).toEqual([
      { name: 'codegraph', type: 'stdio', target: '/usr/local/bin/codegraph serve --mcp' },
    ]);
  });

  it('reads an http server from serverUrl and from url', () => {
    expect(
      parseMcpServers({
        mcpServers: {
          stitch: { serverUrl: 'https://stitch.googleapis.com/mcp', headers: { 'X-Key': 'secret' } },
          other: { url: 'https://example.com/mcp', type: 'http' },
        },
      }),
    ).toEqual([
      { name: 'other', type: 'http', target: 'https://example.com/mcp' },
      { name: 'stitch', type: 'http', target: 'https://stitch.googleapis.com/mcp' },
    ]);
  });

  it('keeps an sse server as sse', () => {
    expect(
      parseMcpServers({ mcpServers: { legacy: { url: 'https://example.com/sse', type: 'sse' } } }),
    ).toEqual([{ name: 'legacy', type: 'sse', target: 'https://example.com/sse' }]);
  });

  it('never exposes a header or an env value', () => {
    const servers = parseMcpServers({
      mcpServers: {
        remote: { serverUrl: 'https://example.com/mcp', headers: { Authorization: 'Bearer secret' } },
        local: { command: 'node', args: ['server.js'], env: { TOKEN: 'secret' } },
      },
    });
    expect(JSON.stringify(servers)).not.toContain('secret');
  });

  it('skips entries it cannot read', () => {
    expect(
      parseMcpServers({
        mcpServers: {
          empty: {},
          broken: 'not an object',
          ok: { command: 'x' },
        },
      }),
    ).toEqual([{ name: 'ok', type: 'stdio', target: 'x' }]);
  });

  it('reads an empty or missing map as no servers', () => {
    expect(parseMcpServers({})).toEqual([]);
    expect(parseMcpServers(null)).toEqual([]);
    expect(parseMcpServers({ mcpServers: {} })).toEqual([]);
  });
});

describe('McpRegistry', () => {
  let tmpRoot: string;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-acp-mcp-test-'));
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('lists the servers of the config file', async () => {
    const configPath = path.join(tmpRoot, 'mcp_config.json');
    await fs.writeFile(
      configPath,
      JSON.stringify({ mcpServers: { codegraph: { command: 'codegraph', args: ['serve'] } } }),
    );
    const registry = new McpRegistry(configPath);
    await expect(registry.list()).resolves.toEqual({
      servers: [{ name: 'codegraph', type: 'stdio', target: 'codegraph serve' }],
      configPath,
    });
  });

  it('reports a missing file as an empty list', async () => {
    const registry = new McpRegistry(path.join(tmpRoot, 'missing.json'));
    await expect(registry.list()).resolves.toEqual({
      servers: [],
      configPath: path.join(tmpRoot, 'missing.json'),
    });
  });

  it('reports a broken file instead of pretending it is empty', async () => {
    const configPath = path.join(tmpRoot, 'broken.json');
    await fs.writeFile(configPath, '{ not json');
    const result = await new McpRegistry(configPath).list();
    expect(result.servers).toEqual([]);
    expect(result.error).toBeTruthy();
  });
});