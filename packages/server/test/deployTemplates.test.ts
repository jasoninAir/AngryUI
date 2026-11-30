import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const PLIST = path.join(REPO_ROOT, 'deploy', 'com.agy-acp.server.plist');
const SERVICE = path.join(REPO_ROOT, 'deploy', 'agy-acp.service');

/**
 * The deploy templates are copied onto a user's machine, so they must not
 * carry the author's home directory or a hard-coded clone location. Both are
 * filled in at install time (`agy-acp install`) or by the user editing the
 * file, using the placeholders asserted below.
 */
describe('deploy templates', () => {
  it('the launchd plist carries no machine-specific paths', () => {
    const template = fs.readFileSync(PLIST, 'utf8');
    // `YOUR_USER` is the intended placeholder; a real user name is not.
    expect(template).not.toMatch(/\/Users\/(?!YOUR_USER)[A-Za-z0-9._-]+/);
    expect(template).not.toMatch(/myprojects/);
    // The repo location is a placeholder, resolved against the real checkout.
    expect(template).toContain('YOUR_REPO_ROOT');
  });

  it('the systemd unit carries no machine-specific paths', () => {
    const unit = fs.readFileSync(SERVICE, 'utf8');
    expect(unit).not.toMatch(/\/Users\/[a-z]/i);
    expect(unit).not.toMatch(/myprojects/);
    expect(unit).toContain('YOUR_REPO_ROOT');
  });

  it('the launchd plist fills every placeholder when installed', () => {
    const template = fs.readFileSync(PLIST, 'utf8');
    const filled = template
      .replaceAll('/Users/YOUR_USER', '/home/tester')
      .replaceAll('YOUR_REPO_ROOT', '/opt/checkouts/agy_acp')
      .replaceAll('/opt/homebrew/bin/node', '/usr/local/bin/node');

    // Every placeholder is consumed, so the installed agent never points at a
    // path that does not exist.
    expect(filled).not.toMatch(/YOUR_(USER|REPO_ROOT)/);
    expect(filled).toContain('/opt/checkouts/agy_acp/packages/server/dist/index.js');
    expect(filled).toContain('/home/tester/Library/Logs/agy-acp.stdout.log');
  });
});

describe('Windows service templates', () => {
  const WINSW = path.join(REPO_ROOT, 'deploy', 'windows', 'agy-acp.winsw.xml');
  const INSTALLER = path.join(REPO_ROOT, 'deploy', 'windows', 'install-service.ps1');

  it('the WinSW descriptor carries no machine-specific paths', () => {
    const template = fs.readFileSync(WINSW, 'utf8');
    expect(template).not.toMatch(/\/Users\/[a-z]/i);
    expect(template).not.toMatch(/myprojects/);
    expect(template).toContain('YOUR_REPO_ROOT');
    expect(template).toContain('YOUR_NODE_BIN');
    expect(template).toContain('YOUR_LOG_DIR');
  });

  it('the WinSW descriptor does not default to LocalSystem', () => {
    const template = fs.readFileSync(WINSW, 'utf8');
    expect(template).not.toMatch(/NT AUTHORITY\\(LocalSystem|SYSTEM)/i);
    expect(template).toContain('<serviceaccount>');
    expect(template).toContain('YOUR_SERVICE_ACCOUNT');
  });

  it('the installer refuses to run the console as LocalSystem', () => {
    const script = fs.readFileSync(INSTALLER, 'utf8');
    // The check must exist; a bare template without it could elevate the
    // console to the most privileged account on the machine.
    expect(script).toMatch(/LocalSystem|SYSTEM/);
    expect(script).toMatch(/throw|exit 1/);
    expect(script).not.toMatch(/\/Users\/[a-z]/i);
  });

  it('the installer fills every placeholder', () => {
    const script = fs.readFileSync(INSTALLER, 'utf8');
    for (const placeholder of ['YOUR_REPO_ROOT', 'YOUR_NODE_BIN', 'YOUR_LOG_DIR', 'YOUR_SERVICE_ACCOUNT']) {
      expect(script).toContain(placeholder);
    }
  });
});

describe.skipIf(process.platform === 'win32')('rendered systemd unit', () => {
  /** Renders the unit the way `agy-acp install` does on Linux. */
  async function render(repoRoot: string): Promise<string> {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const { pathToFileURL } = await import('node:url');
    // `import()` reads a specifier as a URL, so an absolute Windows path would
    // be taken as the scheme "c:" — it has to be a file URL.
    const mod = pathToFileURL(
      path.join(REPO_ROOT, 'packages', 'server', 'bin', 'lib', 'linux-provider.mjs'),
    ).href;
    const script = `import(${JSON.stringify(mod)}).then((m) => process.stdout.write(m.renderUnit(${JSON.stringify(repoRoot)})))`;
    const { stdout } = await promisify(execFile)(process.execPath, ['-e', script], {
      encoding: 'utf8',
    });
    return stdout;
  }

  it('points at the checkout it was installed from', async () => {
    const unit = await render('/opt/checkouts/agy_acp');
    expect(unit).toContain('WorkingDirectory=/opt/checkouts/agy_acp');
    expect(unit).toContain('/opt/checkouts/agy_acp/packages/server/dist/index.js');
    expect(unit).toContain('WantedBy=default.target');
  });

  it('leaves the system-only network target out of the user unit', async () => {
    const unit = await render('/opt/checkouts/agy_acp');
    // `network-online.target` is a system target and has no effect in a user
    // unit; depending on it only confuses operators.
    expect(unit).not.toContain('network-online.target');
  });

  it('gives the service a PATH that finds node and agy', async () => {
    const unit = await render('/opt/checkouts/agy_acp');
    const pathLine = unit.split('\n').find((line) => line.startsWith('Environment=PATH='));
    expect(pathLine).toBeDefined();
    expect(pathLine).toContain('/.local/bin');
    // The node directory comes first so the unit starts even when the shell
    // profile that sets up nvm/fnm is not sourced.
    const entries = pathLine!.slice('Environment=PATH='.length).split(':');
    expect(entries[0]).toMatch(/bin$/);
  });
});
