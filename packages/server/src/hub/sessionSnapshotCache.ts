import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { SessionSnapshot } from '@agy-acp/shared';
import { validateSessionId } from '../security/pathGuard.js';

const CACHE_VERSION = 1;

export interface CachedSessionSnapshot {
  version: number;
  cachedUpdatedAt: string;
  snapshot: SessionSnapshot;
}

/**
 * Persists loaded session snapshots to disk so historical sessions can render
 * immediately after a server restart or worker eviction without blocking on a
 * full `agy acp` process startup + replay.
 */
export class SessionSnapshotCache {
  private readonly cacheDir: string;
  private readonly pendingWrites = new Map<string, Promise<void>>();

  constructor(cacheDir: string) {
    this.cacheDir = cacheDir;
  }

  private getFilePath(sessionId: string): string {
    validateSessionId(sessionId);
    const safeName = Buffer.from(sessionId, 'utf8').toString('base64url');
    return path.join(this.cacheDir, `${safeName}.json`);
  }

  /**
   * Runs `task` after every earlier write for the same session. The manager
   * writes the cache without awaiting it, so the writes for one session
   * overlap; without this order an older snapshot can land last and replace a
   * newer one.
   */
  private enqueue(sessionId: string, task: () => Promise<void>): Promise<void> {
    const previous = this.pendingWrites.get(sessionId) ?? Promise.resolve();
    const next = previous.then(task).catch(() => undefined);
    this.pendingWrites.set(sessionId, next);
    void next.then(() => {
      if (this.pendingWrites.get(sessionId) === next) this.pendingWrites.delete(sessionId);
    });
    return next;
  }

  async read(sessionId: string): Promise<CachedSessionSnapshot | null> {
    // A reader must never see a snapshot older than one already written.
    await this.pendingWrites.get(sessionId);
    try {
      const raw = await fs.readFile(this.getFilePath(sessionId), 'utf8');
      const parsed = JSON.parse(raw) as Partial<CachedSessionSnapshot>;
      if (
        parsed?.version !== CACHE_VERSION ||
        typeof parsed.cachedUpdatedAt !== 'string' ||
        !parsed.snapshot ||
        parsed.snapshot.sessionId !== sessionId ||
        !Array.isArray(parsed.snapshot.messages)
      ) {
        return null;
      }
      const normalized: SessionSnapshot = {
        ...parsed.snapshot,
        status: 'idle',
        isLoaded: true,
        pendingPermission: null,
        pendingPermissions: [],
        error: null,
        queuedPrompts: [],
      };
      return {
        version: CACHE_VERSION,
        cachedUpdatedAt: parsed.cachedUpdatedAt,
        snapshot: normalized,
      };
    } catch {
      return null;
    }
  }

  async write(snapshot: SessionSnapshot): Promise<void> {
    if (!snapshot.isLoaded) return;
    await this.enqueue(snapshot.sessionId, () => this.writeNow(snapshot));
  }

  private async writeNow(snapshot: SessionSnapshot): Promise<void> {
    try {
      await fs.mkdir(this.cacheDir, { recursive: true, mode: 0o700 });
      const payload: CachedSessionSnapshot = {
        version: CACHE_VERSION,
        cachedUpdatedAt: snapshot.updatedAt ?? new Date().toISOString(),
        snapshot: {
          ...snapshot,
          status: 'idle',
          isLoaded: true,
          pendingPermission: null,
          pendingPermissions: [],
          error: null,
          queuedPrompts: [],
        },
      };
      const filePath = this.getFilePath(snapshot.sessionId);
      const tmpPath = `${filePath}.${crypto.randomUUID()}.tmp`;
      await fs.writeFile(tmpPath, JSON.stringify(payload), { mode: 0o600 });
      await fs.rename(tmpPath, filePath);
    } catch {
      // Cache persistence is best-effort; never fail session operations.
    }
  }

  async delete(sessionId: string): Promise<void> {
    await this.enqueue(sessionId, async () => {
      try {
        await fs.rm(this.getFilePath(sessionId), { force: true });
      } catch {
        // Ignore missing or locked cache files
      }
    });
  }
}
