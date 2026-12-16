import type { UserRole } from '../auth/auth.types';

export const INVASION_TYPE = '침공';
export const MIN_INVASION_SERVER_SLOT = 1;
export const MAX_INVASION_SERVER_SLOT = 5;
export const DEFAULT_INVASION_SERVER_SLOT = 1;
export const INVASION_SERVER_NAME_MAX_LENGTH = 20;
/** Stored invasion_server value for schedules of non-invasion bosses. */
export const NO_INVASION_SERVER = 0;

export interface InvasionServer {
  slot: number;
  name: string;
}

export interface InvasionServerActor {
  id: number;
  guildId: number;
  role: UserRole;
  isActive: boolean;
}

export type InvasionServerAuditAction =
  'INVASION_SERVER_CREATED' | 'INVASION_SERVER_RENAMED' | 'INVASION_SERVER_DELETED';

export const defaultInvasionServerName = (slot: number): string => `${INVASION_TYPE}${slot}`;

/**
 * Type segment of a schedule vote key. Invasion server 1 keeps the original
 * `침공` segment so existing vote keys, participants and states stay valid;
 * servers 2..5 use `침공#<slot>`.
 */
export const voteTypeSegment = (type: string, invasionServer: number | null): string =>
  type === INVASION_TYPE && invasionServer !== null && invasionServer > DEFAULT_INVASION_SERVER_SLOT
    ? `${type}#${invasionServer}`
    : type;

export const scheduleVoteKey = (occurrence: {
  type: string;
  region: string;
  boss: string;
  spawnTime: number;
  invasionServer: number | null;
}): string =>
  `${voteTypeSegment(occurrence.type, occurrence.invasionServer)}|${occurrence.region}|${occurrence.boss}|${occurrence.spawnTime}`;

/** API value (null for non-invasion bosses) to stored column value. */
export const toStoredInvasionServer = (invasionServer: number | null): number =>
  invasionServer ?? NO_INVASION_SERVER;

/** Stored column value to API value. */
export const fromStoredInvasionServer = (stored: number): number | null =>
  stored === NO_INVASION_SERVER ? null : stored;
