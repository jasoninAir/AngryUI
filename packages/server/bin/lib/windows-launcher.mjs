#!/usr/bin/env node
/**
 * Background launcher for the Windows login-startup fallback.
 *
 * The per-user Run key has room for one command line. This script keeps that
 * line short and stable: the launcher starts the server detached with hidden
 * windows, then exits, so no supervisor or console window stays resident.
 */
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { REPO_ROOT, resolveNodeBin } from './shared.mjs';

const argv = process.argv.slice(2);
let logDir = path.join(os.homedir(), '.agy-acp', 'logs');
const flag = argv.findIndex((arg) => arg === '--log-dir' || arg.startsWith('--log-dir='));
if (flag !== -1) {
  logDir = argv[flag].startsWith('--log-dir=')
    ? argv[flag].slice('--log-dir='.length)
    : argv[flag + 1] || logDir;
}

fs.mkdirSync(logDir, { recursive: true });
const script = path.join(REPO_ROOT, 'packages', 'server', 'dist', 'index.js');
const child = spawn(resolveNodeBin(), [script, '--log-dir', logDir], {
  cwd: REPO_ROOT,
  detached: true,
  stdio: 'ignore',
  windowsHide: true,
});
child.unref();
