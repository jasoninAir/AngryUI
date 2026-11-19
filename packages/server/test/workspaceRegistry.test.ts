import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ConfigStore,
  parseCliArgs,
  resolveRuntimeConfig,
} from '../src/config/configStore.js';
import { ConflictError, NotFoundError, SecurityError, ValidationError } from '../src/errors.js';
import { WorkspaceRegistry } from '../src/workspace/workspaceRegistry.js';

describe('ConfigStore and WorkspaceRegistry', () => {
  let tmpRoot: string;
  let allowedRoot: string;
  let outsideRoot: string;
  let configPath: string;
  let configStore: ConfigStore;
  let registry: WorkspaceRegistry;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-acp-ws-test-'));
    allowedRoot = path.join(tmpRoot, 'allowed');
    outsideRoot = path.join(tmpRoot, 'outside');
    configPath = path.join(tmpRoot, 'cfg', 'config.json');
    await fs.mkdir(allowedRoot, { recursive: true });
    await fs.mkdir(outsideRoot, { recursive: true });
    configStore = new ConfigStore(configPath);
    registry = new WorkspaceRegistry(configStore, { defaultAllowedRoots: [allowedRoot] });
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('returns default config when file is missing and serializes concurrent updates', async () => {
    const initial = await configStore.load();
    expect(initial.server.port).toBe(8787);
    expect(initial.workspaces).toEqual([]);

    await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        configStore.update((cfg) => ({
          ...cfg,
          sessionWorkspaceMap: {
            ...cfg.sessionWorkspaceMap,
            [`sess-${idx}`]: `ws-${idx}`,
          },
        })),
      ),
    );

    const reloaded = await configStore.load();
    expect(Object.keys(reloaded.sessionWorkspaceMap)).toHaveLength(10);
    for (let idx = 0; idx < 10; idx += 1) {
      expect(reloaded.sessionWorkspaceMap[`sess-${idx}`]).toBe(`ws-${idx}`);
    }
  });

  it('resolves runtime config with CLI > env > file > default precedence', async () => {
    await configStore.save({
      ...(await configStore.load()),
      server: { host: '127.0.0.1', port: 9001, idleTimeoutMinutes: 15 },
      agy: {
        binPath: '/custom/agy',
        proxyEnv: { HTTP_PROXY: 'http://127.0.0.1:7890' },
      },
    });
    const fileCfg = await configStore.load();
    const envCfg = resolveRuntimeConfig(
      {},
      { AGY_ACP_HOST: '10.0.0.2', AGY_ACP_PORT: '9100' },
      fileCfg,
    );
    expect(envCfg.server.host).toBe('10.0.0.2');
    expect(envCfg.server.port).toBe(9100);
    expect(envCfg.agy.binPath).toBe('/custom/agy');

    const cli = parseCliArgs(['--host', '0.0.0.0', '--port=9200', '--config=/tmp/c.json']);
    const cliCfg = resolveRuntimeConfig(
      cli,
      { AGY_ACP_HOST: '10.0.0.2', AGY_ACP_PORT: '9100' },
      fileCfg,
    );
    expect(cliCfg.server.host).toBe('0.0.0.0');
    expect(cliCfg.server.port).toBe(9200);
    expect(cli.configPath).toBe('/tmp/c.json');
    expect(() => parseCliArgs(['--port', '99999'])).toThrow(ValidationError);
  });

  it('performs workspace CRUD without deleting disk files and cleans session mappings', async () => {
    const projectDir = path.join(allowedRoot, 'my-proj');
    const fileInProj = path.join(projectDir, 'README.md');
    await fs.mkdir(projectDir, { recursive: true });
    await fs.writeFile(fileInProj, '# Hello', 'utf8');

    const ws = await registry.addWorkspace({ path: projectDir, name: 'My Project' });
    expect(ws.name).toBe('My Project');
    expect(ws.path).toBe(await fs.realpath(projectDir));

    await expect(registry.addWorkspace({ path: projectDir })).rejects.toThrow(ConflictError);
    await expect(registry.addWorkspace({ path: outsideRoot })).rejects.toThrow(SecurityError);
    await expect(registry.addWorkspace({ path: fileInProj })).rejects.toThrow(ValidationError);

    await registry.bindSessionToWorkspace('sess-1', ws.id);
    expect(await registry.getWorkspaceIdForSession('sess-1')).toBe(ws.id);

    await registry.removeWorkspace(ws.id);
    expect(await registry.listWorkspaces()).toEqual([]);
    expect(await registry.getWorkspaceIdForSession('sess-1')).toBeNull();
    // Disk files untouched
    expect(await fs.readFile(fileInProj, 'utf8')).toBe('# Hello');
    await expect(registry.removeWorkspace(ws.id)).rejects.toThrow(NotFoundError);
  });

  it('lists only subdirectories within allowedRoots and blocks symlink escapes', async () => {
    const subA = path.join(allowedRoot, 'alpha');
    const hidden = path.join(allowedRoot, '.hidden');
    const outsideSub = path.join(outsideRoot, 'secret-dir');
    await fs.mkdir(subA);
    await fs.mkdir(hidden);
    await fs.mkdir(outsideSub);
    await fs.writeFile(path.join(allowedRoot, 'ignore-file.txt'), 'content');
    await fs.symlink(outsideSub, path.join(allowedRoot, 'escape-link'));

    const res = await registry.listSubdirectories();
    expect(res.currentPath).toBe(await fs.realpath(allowedRoot));
    expect(res.parentPath).toBeNull();
    expect(res.dirs.map((d) => d.name)).toEqual(['alpha', '.hidden']);

    const subRes = await registry.listSubdirectories(subA);
    expect(subRes.parentPath).toBe(await fs.realpath(allowedRoot));

    await expect(registry.listSubdirectories(outsideRoot)).rejects.toThrow(SecurityError);
  });

  it('searches files across primary and additional roots, breaks cycles, and ranks basename matches', async () => {
    const proj = path.join(allowedRoot, 'proj');
    const extra = path.join(allowedRoot, 'extra');
    await fs.mkdir(path.join(proj, 'src', 'deep'), { recursive: true });
    await fs.mkdir(path.join(proj, 'node_modules', 'pkg'), { recursive: true });
    await fs.mkdir(path.join(proj, '.git'), { recursive: true });
    await fs.mkdir(extra, { recursive: true });

    await fs.writeFile(path.join(proj, 'src', 'deep', 'config.ts'), 'export {}');
    await fs.writeFile(path.join(proj, 'src', 'my-config-helper.ts'), 'export {}');
    await fs.writeFile(path.join(proj, 'node_modules', 'pkg', 'config.js'), 'ignored');
    await fs.writeFile(path.join(proj, '.git', 'config'), 'ignored');
    await fs.writeFile(path.join(extra, 'extra-config.json'), '{}');

    // Symlink cycle inside proj
    await fs.symlink(path.join(proj, 'src'), path.join(proj, 'src', 'deep', 'loop'));
    // Escaping symlink
    await fs.writeFile(path.join(outsideRoot, 'secret-config.txt'), 'secret');
    await fs.symlink(
      path.join(outsideRoot, 'secret-config.txt'),
      path.join(proj, 'leak-config.txt'),
    );

    const validatedExtra = await registry.setSessionAdditionalDirs('sess-a', [extra, extra]);
    expect(validatedExtra).toHaveLength(1);

    const searchRes = await registry.searchFiles([proj, ...validatedExtra], 'config.ts', 30);
    const relPaths = searchRes.files.map((f) => f.relativePath);
    expect(relPaths[0]).toBe('src/deep/config.ts');
    expect(relPaths.some((p) => p.includes('node_modules'))).toBe(false);
    expect(relPaths.some((p) => p.includes('.git'))).toBe(false);
    expect(relPaths.some((p) => p.includes('leak-config'))).toBe(false);

    const allConfig = await registry.searchFiles([proj, ...validatedExtra], 'config', 30);
    expect(allConfig.files.some((f) => f.relativePath === 'extra-config.json' && f.rootIndex === 1)).toBe(
      true,
    );
  });
});
