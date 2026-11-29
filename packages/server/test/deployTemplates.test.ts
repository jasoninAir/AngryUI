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
