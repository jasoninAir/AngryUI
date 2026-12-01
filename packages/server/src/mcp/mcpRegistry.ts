import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { McpServerInfo } from '@agy-acp/shared';

export interface McpListResult {
  servers: McpServerInfo[];
  /** Where the list was read from, so the panel can say so. */
  configPath: string;
  /** Why the list is empty or partial, when that is not simply "nothing configured". */
  error?: string;
}

/** The file the Antigravity CLI reads its MCP servers from. */
export function defaultMcpConfigPath(): string {
  return path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json');
}

/**
 * Reads the `mcpServers` map of the CLI config.
 *
 * Only what the panel shows is kept: an HTTP server carries its credential in
 * the headers, and those must never leave the server process.
 */
export function parseMcpServers(raw: unknown): McpServerInfo[] {
  if (!raw || typeof raw !== 'object') return [];
  const servers = (raw as { mcpServers?: unknown }).mcpServers;
  if (!servers || typeof servers !== 'object') return [];

  const out: McpServerInfo[] = [];
  for (const [name, value] of Object.entries(servers as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const entry = value as Record<string, unknown>;
    const url = typeof entry.url === 'string' ? entry.url : entry.serverUrl;
    if (typeof url === 'string' && url.trim() !== '') {
      out.push({
        name,
        type: entry.type === 'sse' ? 'sse' : 'http',
        target: url.trim(),
      });
      continue;
    }
    if (typeof entry.command === 'string' && entry.command.trim() !== '') {
      const args = Array.isArray(entry.args)
        ? entry.args.filter((arg): arg is string => typeof arg === 'string')
        : [];
      out.push({
        name,
        type: 'stdio',
        target: [entry.command.trim(), ...args].join(' '),
      });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The MCP servers the agent is configured with.
 *
 * The agent loads this file itself when a session starts, so the console only
 * reads it to show what the session actually has; it never supplies the
 * servers, which would start them a second time.
 */
export class McpRegistry {
  private readonly configPath: string;

  constructor(configPath?: string) {
    this.configPath = configPath ?? defaultMcpConfigPath();
  }

  getConfigPath(): string {
    return this.configPath;
  }

  async list(): Promise<McpListResult> {
    let rawText: string;
    try {
      rawText = await fs.readFile(this.configPath, 'utf8');
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        return { servers: [], configPath: this.configPath };
      }
      return {
        servers: [],
        configPath: this.configPath,
        error: err instanceof Error ? err.message : String(err),
      };
    }

    try {
      return { servers: parseMcpServers(JSON.parse(rawText)), configPath: this.configPath };
    } catch (err) {
      return {
        servers: [],
        configPath: this.configPath,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
