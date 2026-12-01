import type { Workspace } from './config.js';

export type SessionStatus = 'idle' | 'running' | 'awaiting_permission' | 'error';

/** The prompt modes a client may ask for. */
export const PROMPT_MODES = ['now', 'queue', 'interrupt'] as const;

export type PromptMode = (typeof PROMPT_MODES)[number];

export interface ConfigOptionValue {
  value: string;
  name: string;
  description?: string;
  group?: string;
}

export interface ConfigOption {
  id: string;
  name: string;
  description?: string;
  category?: string;
  type: 'select' | string;
  currentValue: string;
  options: ConfigOptionValue[];
}

export interface AvailableCommand {
  name: string;
  description: string;
  inputHint?: string;
}

export interface ContextUsage {
  used: number;
  size: number;
  cost?: {
    amount: number;
    currency: string;
  };
}

export interface PermissionOption {
  optionId: string;
  name: string;
  kind: string;
}

export interface PermissionToolCallSummary {
  toolCallId: string;
  title?: string;
  kind?: string;
  status?: string;
  rawInput?: unknown;
  locations?: Array<{ path: string; line?: number }>;
}

export interface PendingPermission {
  requestId: string;
  sessionId: string;
  toolCall: PermissionToolCallSummary;
  options: PermissionOption[];
  createdAt: string;
}

export interface SessionOverviewItem {
  sessionId: string;
  workspaceId: string | null;
  title: string;
  status: SessionStatus;
  pendingPermissionCount: number;
  updatedAt: string | null;
  isLoaded: boolean;
  hasCompletedWork?: boolean;
  lastCompletedAt?: string | null;
  errorMessage?: string;
  isAuthError?: boolean;
  /** Cumulative steps (user prompts + tool calls) in this session. */
  stepCount?: number;
}

export interface SessionListItem {
  sessionId: string;
  workspaceId: string | null;
  title: string;
  cwd: string;
  updatedAt: string | null;
  status: SessionStatus;
  isLoaded: boolean;
  pendingPermissionCount: number;
  additionalDirectories: string[];
  archived?: boolean;
  starred?: boolean;
  /** Whether this session's worker runs with --dangerously-skip-permissions. */
  skipPermissions?: boolean;
  hasCompletedWork?: boolean;
  lastCompletedAt?: string | null;
  /** Cumulative steps (user prompts + tool calls) in this session. */
  stepCount?: number;
}

export interface WorkspaceSessionGroup {
  id: string;
  name: string;
  path: string | null;
  isUnassigned: boolean;
  /** Whether the workspace is pinned to the top of the sidebar. */
  starred?: boolean;
  workspace: Workspace | null;
  sessions: SessionListItem[];
}
