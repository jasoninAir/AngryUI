import { describe, expect, it } from 'vitest';
import { isActiveSession } from '../components/sidebar/sessionFilters';

function session(overrides: Partial<Parameters<typeof isActiveSession>[0]> = {}) {
  return {
    status: 'idle' as const,
    pendingPermissionCount: 0,
    isLoaded: false,
    hasCompletedWork: false,
    ...overrides,
  };
}

describe('isActiveSession', () => {
  it('keeps a running session', () => {
    expect(isActiveSession(session({ status: 'running' }))).toBe(true);
  });

  it('keeps a session waiting for an approval', () => {
    expect(isActiveSession(session({ status: 'awaiting_permission' }))).toBe(true);
    expect(isActiveSession(session({ pendingPermissionCount: 1 }))).toBe(true);
  });

  it('keeps a standby session', () => {
    expect(isActiveSession(session({ isLoaded: true }))).toBe(true);
  });

  it('keeps a session that finished its turn while the worker is alive', () => {
    expect(isActiveSession(session({ isLoaded: true, hasCompletedWork: true }))).toBe(true);
    expect(isActiveSession(session({ hasCompletedWork: true }))).toBe(true);
  });

  it('drops a session whose worker was reaped', () => {
    expect(
      isActiveSession(session({ status: 'idle', isLoaded: false, hasCompletedWork: false })),
    ).toBe(false);
  });
});
