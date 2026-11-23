/** Where a skill lives: the user's home directory or the active workspace. */
export type SkillScope = 'global' | 'workspace';

/**
 * A skill directory discovered on disk. ACP only *reports* the commands an
 * agent exposes; it has no API for enabling or disabling a skill, so the
 * console manages the skill directories themselves.
 */
export interface SkillEntry {
  /** Stable identity: `${scope}:${sourceDir}:${name}`. */
  id: string;
  name: string;
  description: string;
  scope: SkillScope;
  /** Skills root the entry was found in, e.g. `~/.agents/skills`. */
  source: string;
  /** Absolute path of the skill directory (with `.disabled` when parked). */
  path: string;
  enabled: boolean;
}

export interface SkillsListResponse {
  skills: SkillEntry[];
}

export interface SkillToggleResponse {
  skill: SkillEntry;
}