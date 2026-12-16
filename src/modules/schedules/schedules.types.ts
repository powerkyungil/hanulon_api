import type { UserRole } from '../auth/auth.types';

export interface ScheduleActor {
  id: number;
  guildId: number;
  role: UserRole;
  nickname: string;
  isActive: boolean;
  deputyId?: number;
  actorUserId?: number;
  actorNickname?: string;
}

export interface BossSchedule {
  id: number;
  bossDefinitionId: number;
  type: string;
  region: string;
  boss: string;
  /** Invasion server slot (1..5) for invasion bosses, otherwise null. */
  invasionServer: number | null;
  invasionServerName: string | null;
  spawnTime: number;
  isMung: boolean;
}

export interface ScheduleKey {
  type: string;
  region: string;
  boss: string;
  invasionServer?: number | null;
}

export interface ScheduleInput extends ScheduleKey {
  bossDefinitionId?: number;
  spawnTime: number;
}

export interface ResolvedScheduleInput extends ScheduleInput {
  bossDefinitionId: number;
  invasionServer: number | null;
}

export interface ParticipationToggleInput extends ScheduleInput {
  characterKey?: string;
}

export interface VoteOccurrence {
  id: number | null;
  type: string;
  region: string;
  boss: string;
  invasionServer: number | null;
  invasionServerName: string | null;
  spawnTime: number;
  isFixed: boolean;
  isHistory: boolean;
}

export const GUILD_DUNGEON_KEY = { type: '고정', region: '공통', boss: '길던' } as const;

export const isGuildDungeon = (key: { type: string; region: string; boss: string }): boolean =>
  key.type === GUILD_DUNGEON_KEY.type &&
  key.region === GUILD_DUNGEON_KEY.region &&
  key.boss === GUILD_DUNGEON_KEY.boss;

export interface GuildDungeonInput {
  dayOfWeek: number;
  timeText: string;
}

export interface GuildDungeonSchedule extends GuildDungeonInput {
  id: number;
  effectiveAt: number;
}

export interface GuildDungeonPeriod {
  timeText: string;
  days: string;
  effectiveAt: number;
  effectiveUntil: number | null;
}
