import { describe, expect, it } from 'vitest';
import { classifyAgentLog } from '../src/acp/sessionManager.js';

const line = (text: string) => `E1127 23:04:00.000000  1 errorreport.go:282] ${text}`;

describe('classifyAgentLog', () => {
  it('reads a region rejection from the AICode backend', () => {
    const verdict = classifyAgentLog([
      line('AICode rejected request with LOCATION_NOT_ELIGIBLE; hiding AICode-backed flags'),
      line('AICode request for fetch_config failed (PERMISSION_DENIED (code 403))'),
    ]);
    expect(verdict?.kind).toBe('region');
    expect(verdict?.detail).toContain('LOCATION_NOT_ELIGIBLE');
  });

  it('reads a region rejection from the model endpoint', () => {
    const verdict = classifyAgentLog([
      line('transport error (InvalidArgument, HTTP 400): User location is not supported for the API use.'),
    ]);
    expect(verdict?.kind).toBe('region');
  });

  it('reads an auth rejection', () => {
    expect(classifyAgentLog([line('invalid_grant: token has been expired')])?.kind).toBe('auth');
  });

  it('reads quota exhaustion', () => {
    expect(classifyAgentLog([line('RESOURCE_EXHAUSTED: quota exceeded')])?.kind).toBe('quota');
  });

  it('falls back to a generic upstream error', () => {
    expect(classifyAgentLog([line('agent executor error: generating and executing')])?.kind).toBe(
      'unknown',
    );
  });

  it('ignores benign startup reconciliation noise', () => {
    const verdict = classifyAgentLog([
      line('[Summaries] failed to generate summary for 6a07ab83 while reconciling: conversation not found'),
      'W1127 23:27:52 cache.go:201] Failed to refresh cache in background: admin controls not applicable',
    ]);
    expect(verdict).toBeNull();
  });

  it('prefers the most recent matching line', () => {
    const verdict = classifyAgentLog([
      line('agent executor error: old failure'),
      line('User location is not supported for the API use.'),
    ]);
    expect(verdict?.kind).toBe('region');
    expect(verdict?.detail).toContain('User location');
  });
});