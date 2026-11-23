import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { SkillEntry, SkillScope } from '@agy-acp/shared';
import { SecurityError, ValidationError } from '../errors.js';
import type { WorkspaceRegistry } from '../workspace/workspaceRegistry.js';

/**
 * Parked skills get this suffix. The agent scans its skill directories on
 * start, so renaming the directory is the only reliable way to stop it from
 * loading one — ACP itself has no enable/disable call.
 */
const DISABLED_SUFFIX = '.disabled';
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

interface SkillRoot {
  scope: SkillScope;
  dir: string;
}

/** Reads `name` and `description` out of a SKILL.md frontmatter block. */
function parseFrontmatter(text: string): { name?: string; description?: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match) return {};
  const result: { name?: string; description?: string } = {};
  const lines = match[1]!.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const field = /^(name|description):\s*(.*)$/.exec(lines[i]!);
    if (!field) continue;
    let value = field[2]!.trim();
    // YAML block scalars (`description: |` / `>-`) carry their text on the
    // following indented lines.
    if (value === '|' || value === '>' || value === '|-' || value === '>-') {
      const collected: string[] = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1]!)) {
        i += 1;
        collected.push(lines[i]!.trim());
      }
      value = collected.join(value.startsWith('>') ? ' ' : '\n');
    }
    value = value.replace(/^["']|["']$/g, '');
    if (field[1] === 'name') result.name = value;
    else result.description = value;
  }
  return result;
}

async function readSkillManifest(dir: string): Promise<{ name?: string; description?: string } | null> {
  try {
    const stat = await fs.stat(dir);
    if (!stat.isDirectory()) return null;
  } catch {
    return null;
  }
  try {
    const text = await fs.readFile(path.join(dir, 'SKILL.md'), 'utf8');
    return parseFrontmatter(text);
  } catch {
    return null;
  }
}

/**
 * Lists the skills available to a workspace (and the ones in the user's home
 * directory) and lets the user park one so the agent stops loading it.
 */
export class SkillRegistry {
  constructor(private readonly workspaceRegistry: WorkspaceRegistry) {}

  private async roots(workspaceId?: string): Promise<SkillRoot[]> {
    const home = os.homedir();
    const roots: SkillRoot[] = [
      { scope: 'global', dir: path.join(home, '.agents', 'skills') },
      { scope: 'global', dir: path.join(home, '.claude', 'skills') },
    ];
    if (workspaceId) {
      try {
        const workspace = await this.workspaceRegistry.getWorkspace(workspaceId);
        roots.push(
          { scope: 'workspace', dir: path.join(workspace.path, '.agents', 'skills') },
          { scope: 'workspace', dir: path.join(workspace.path, '.claude', 'skills') },
        );
      } catch {
        // An unknown workspace simply contributes no workspace-scoped roots.
      }
    }
    return roots;
  }

  private async scanRoot(root: SkillRoot, out: SkillEntry[]): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(root.dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const disabled = entry.name.endsWith(DISABLED_SUFFIX);
      const name = disabled ? entry.name.slice(0, -DISABLED_SUFFIX.length) : entry.name;
      if (!SAFE_NAME.test(name) || name.startsWith('.')) continue;
      const full = path.join(root.dir, entry.name);
      const manifest = await readSkillManifest(full);
      if (!manifest) continue;
      out.push({
        id: `${root.scope}:${root.dir}:${name}`,
        name: manifest.name || name,
        description: manifest.description || '',
        scope: root.scope,
        source: root.dir.replace(os.homedir(), '~'),
        path: full,
        enabled: !disabled,
      });
    }
  }

  async list(workspaceId?: string): Promise<SkillEntry[]> {
    const collected: SkillEntry[] = [];
    for (const root of await this.roots(workspaceId)) {
      await this.scanRoot(root, collected);
    }
    // The same skill is commonly symlinked into both `.agents/skills` and
    // `.claude/skills`; show it once, keyed by its real path.
    const seen = new Set<string>();
    const out: SkillEntry[] = [];
    for (const entry of collected) {
      let key = entry.path;
      try {
        key = await fs.realpath(entry.path);
      } catch {
        // keep the literal path when the target cannot be resolved
      }
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(entry);
    }
    // Workspace skills first: they are the ones the user is working on.
    return out.sort((a, b) =>
      a.scope === b.scope ? a.name.localeCompare(b.name) : a.scope === 'workspace' ? -1 : 1,
    );
  }

  /** Renames the directory so the agent stops (or resumes) loading the skill. */
  async setEnabled(
    skillPath: string,
    enabled: boolean,
    workspaceId?: string,
  ): Promise<SkillEntry> {
    if (typeof skillPath !== 'string' || !path.isAbsolute(skillPath)) {
      throw new ValidationError('path must be an absolute skill directory');
    }
    const roots = await this.roots(workspaceId);
    const resolved = path.resolve(skillPath);
    const parent = path.dirname(resolved);
    const base = path.basename(resolved);

    const root = roots.find((candidate) => path.resolve(candidate.dir) === parent);
    if (!root) {
      throw new SecurityError('Skill path is outside the known skill directories');
    }

    const currentName = enabled && base.endsWith(DISABLED_SUFFIX)
      ? base.slice(0, -DISABLED_SUFFIX.length)
      : base;
    if (!SAFE_NAME.test(currentName)) {
      throw new ValidationError('Unsafe skill directory name');
    }

    const parked = path.join(parent, `${currentName}${DISABLED_SUFFIX}`);
    const active = path.join(parent, currentName);
    const target = enabled ? active : parked;
    const source = enabled ? parked : active;

    if (source !== target) {
      try {
        await fs.access(source);
      } catch {
        throw new ValidationError('Skill directory is not in the expected state');
      }
      await fs.rename(source, target);
    }

    const manifest = (await readSkillManifest(target)) ?? {};
    return {
      id: `${root.scope}:${parent}:${currentName}`,
      name: manifest.name || currentName,
      description: manifest.description || '',
      scope: root.scope,
      source: parent.replace(os.homedir(), '~'),
      path: target,
      enabled,
    };
  }
}