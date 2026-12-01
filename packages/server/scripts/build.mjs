/**
 * Bundles the server into a single file.
 *
 * The published package has to run on a machine that has nothing but its own
 * dependencies, so the workspace package `@agy-acp/shared` is bundled in
 * rather than looked up in `node_modules`. Everything that is a real
 * dependency stays external and is installed by npm.
 */
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.resolve(HERE, '..');
const REPO_ROOT = path.resolve(SERVER_DIR, '..', '..');
const OUT_DIR = path.join(SERVER_DIR, 'dist');

// A stale file from an earlier build would end up in the published package.
await fs.rm(OUT_DIR, { recursive: true, force: true });

await build({
  entryPoints: [path.join(SERVER_DIR, 'src', 'index.ts')],
  outfile: path.join(SERVER_DIR, 'dist', 'index.js'),
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  sourcemap: true,
  // The runtime dependencies are installed by npm; everything else is bundled.
  packages: 'external',
  alias: {
    '@agy-acp/shared': path.join(REPO_ROOT, 'packages', 'shared', 'src', 'index.ts'),
  },
});
