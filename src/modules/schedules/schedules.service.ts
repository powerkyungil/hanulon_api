import { AppError } from '../../shared/errors/app-error';
import type { BossDefinition } from '../bosses/bosses.types';
import { BossesService } from '../bosses/bosses.service';
import { InvasionServersService } from '../invasion-servers/invasion-servers.service';
import { scheduleVoteKey } from '../invasion-servers/invasion-servers.types';
import { SchedulesRepository } from './schedules.repository';
import {
  GUILD_DUNGEON_KEY,
  isGuildDungeon,
  type BossSchedule,
  type GuildDungeonInput,
  type GuildDungeonSchedule,
  type ParticipationToggleInput,
  type ResolvedScheduleInput,
  type ScheduleActor,
  type ScheduleInput,
  type ScheduleKey,
  type VoteOccurrence,
} from './schedules.types';

const MAX_EPOCH_MS = 8_640_000_000_000_000;
const DAY_LABELS = ['일', '월', '화', '수', '목', '금', '토'];
type FixedRule = Pick<BossDefinition, 'type' | 'region' | 'boss' | 'days' | 'timeText'>;

export class SchedulesService {
  public constructor(
    private readonly repository: SchedulesRepository,
    private readonly bossesService: BossesService,
    private readonly invasionServersService: InvasionServersService,
    private readonly retentionDays: number,
  ) {}

  public getGuildDungeon(userId: number, guildId: number): GuildDungeonSchedule | null {
    this.requireActiveActor(userId, guildId);
    return this.repository.findGuildDungeon(guildId);
  }

  public saveGuildDungeon(
    userId: number,
    guildId: number,
    input: GuildDungeonInput,
  ): GuildDungeonSchedule {
    return this.repository.saveGuildDungeon(this.requireManager(userId, guildId), input);
  }

  public getSchedules(userId: number, guildId: number): BossSchedule[] {
    this.requireActiveActor(userId, guildId);
    this.bossesService.ensureDefinitions(guildId);
    return this.repository.findAll(guildId);
  }

  public saveSchedules(userId: number, guildId: number, inputs: ScheduleInput[]): void {
    const actor = this.requireActiveActor(userId, guildId);
    if (inputs.length === 0) {
      throw new AppError('SCHEDULE_LIST_EMPTY', '등록할 일정을 하나 이상 전달해 주세요.', 422);
    }
    const resolved = inputs.map((input) => this.resolveInput(guildId, input));
    const keys = resolved.map((input) => `${input.bossDefinitionId}|${input.invasionServer ?? 0}`);
    if (new Set(keys).size !== keys.length) {
      throw new AppError('SCHEDULE_DUPLICATED', '같은 보스 일정이 중복되어 있습니다.', 409);
    }
    this.repository.saveMany(actor, resolved);
  }

  public cut(userId: number, guildId: number, key: ScheduleKey): number {
    const actor = this.requireActiveActor(userId, guildId);
    const definition = this.requireCooldownDefinition(guildId, key);
    const invasionServer = this.resolveInvasionServer(guildId, definition.type, key);
    const spawnTime = Date.now() + Math.round(definition.cooldownHours * 3_600_000);
    this.repository.replaceForAction(
      actor,
      { ...key, bossDefinitionId: definition.id, invasionServer, spawnTime },
      false,
      'SCHEDULE_CUT',
    );
    return spawnTime;
  }

  public mung(userId: number, guildId: number, input: ScheduleInput): number {
    const actor = this.requireActiveActor(userId, guildId);
    this.validateInput(input);
    const definition = this.requireCooldownDefinition(guildId, input);
    const invasionServer = this.resolveInvasionServer(guildId, definition.type, input);
    const current = this.repository.findByDefinition(guildId, definition.id, invasionServer);
    if (!current || current.spawnTime !== input.spawnTime) {
      throw new AppError(
        'SCHEDULE_CURRENT_SPAWN_MISMATCH',
        '현재 일정이 변경되었습니다. 새로고침 후 다시 시도해 주세요.',
        409,
      );
    }
    const nextSpawn = current.spawnTime + Math.round(definition.cooldownHours * 3_600_000);
    this.repository.replaceForAction(
      actor,
      { ...input, bossDefinitionId: definition.id, invasionServer, spawnTime: nextSpawn },
      true,
      'SCHEDULE_MUNG',
    );
    return nextSpawn;
  }

  public deleteSchedule(userId: number, guildId: number, scheduleId: number): void {
    const actor = this.requireActiveActor(userId, guildId);
    const schedule = this.repository.findById(guildId, scheduleId);
    if (!schedule) throw new AppError('SCHEDULE_NOT_FOUND', '보스 일정을 찾을 수 없습니다.', 404);
    this.repository.delete(actor, schedule);
  }

  public resetSchedules(userId: number, guildId: number): number {
    return this.repository.resetAll(this.requireManager(userId, guildId));
  }

  public getTargetDefinitionIds(userId: number, guildId: number): number[] {
    this.requireActiveActor(userId, guildId);
    return this.repository.findTargetDefinitionIds(guildId);
  }

  public getTargetBosses(userId: number, guildId: number): string[] {
    const targetIds = new Set(this.getTargetDefinitionIds(userId, guildId));
    return this.bossesService
      .getDefinitions(userId, guildId)
      .filter((definition) => targetIds.has(definition.id))
      .map((definition) => definition.boss);
  }

  public replaceTargetDefinitionIds(
    userId: number,
    guildId: number,
    bossDefinitionIds: number[],
  ): void {
    const actor = this.requireManager(userId, guildId);
    const normalized = [...new Set(bossDefinitionIds)].sort((a, b) => a - b);
    if (normalized.length !== bossDefinitionIds.length) {
      throw new AppError('PARTICIPATION_TARGETS_INVALID', '참여 보스 목록을 확인해 주세요.', 422);
    }
    const knownIds = new Set(
      this.bossesService.getDefinitions(userId, guildId).map((definition) => definition.id),
    );
    if (normalized.some((id) => !knownIds.has(id))) {
      throw new AppError(
        'PARTICIPATION_TARGET_NOT_FOUND',
        '등록되지 않은 보스가 포함되어 있습니다.',
        422,
      );
    }
    this.repository.replaceTargetDefinitionIds(actor, normalized);
  }

  public replaceTargetBosses(userId: number, guildId: number, bosses: string[]): void {
    const normalized = [...new Set(bosses.map((boss) => boss.trim()))].filter(Boolean).sort();
    if (normalized.length !== bosses.length || normalized.some((boss) => boss.includes('|'))) {
      throw new AppError('PARTICIPATION_TARGETS_INVALID', '참여 보스 목록을 확인해 주세요.', 422);
    }
    const definitions = this.bossesService.getDefinitions(userId, guildId);
    const knownNames = new Set(definitions.map((definition) => definition.boss));
    if (normalized.some((boss) => !knownNames.has(boss))) {
      throw new AppError(
        'PARTICIPATION_TARGET_NOT_FOUND',
        '등록되지 않은 보스가 포함되어 있습니다.',
        422,
      );
    }
    this.replaceTargetDefinitionIds(
      userId,
      guildId,
      definitions
        .filter((definition) => normalized.includes(definition.boss))
        .map((definition) => definition.id),
    );
  }

  public getParticipants(userId: number, guildId: number): Record<string, string[]> {
    this.requireActiveActor(userId, guildId);
    return this.repository.findParticipants(guildId, this.historyCutoff());
  }

  public getClosedVoteKeys(userId: number, guildId: number): string[] {
    this.requireActiveActor(userId, guildId);
    return this.repository.findClosedVoteKeys(guildId, this.historyCutoff());
  }

  public getVoteOccurrences(
    userId: number,
    guildId: number,
    startMs: number,
    endMs: number,
  ): VoteOccurrence[] {
    this.requireActiveActor(userId, guildId);
    const targetKeys = this.repository.findTargetKeys(guildId);
    const targetSet = new Set(targetKeys.map((target) => this.bossKey(target)));
    const current = this.repository
      .findAll(guildId)
      .filter(
        (schedule) =>
          targetSet.has(this.bossKey(schedule)) &&
          schedule.spawnTime >= startMs &&
          schedule.spawnTime <= endMs,
      )
      .map<VoteOccurrence>((schedule) => ({
        id: schedule.id,
        type: schedule.type,
        region: schedule.region,
        boss: schedule.boss,
        invasionServer: schedule.invasionServer,
        invasionServerName: schedule.invasionServerName,
        spawnTime: schedule.spawnTime,
        isFixed: false,
        isHistory: false,
      }));
    const currentKeys = new Set(current.map((occurrence) => this.voteKey(occurrence)));
    const history = this.repository
      .findHistory(guildId, startMs, endMs)
      .filter((occurrence) => !currentKeys.has(this.voteKey(occurrence)));
    const fixed = this.buildFixedOccurrences(
      this.bossesService
        .getDefinitions(userId, guildId)
        .filter(
          (definition) =>
            definition.type === '고정' &&
            !isGuildDungeon(definition) &&
            targetSet.has(this.bossKey(definition)),
        ),
      startMs,
      endMs,
    );
    const dungeonTargeted = targetSet.has(this.bossKey(GUILD_DUNGEON_KEY));
    const recordedDungeonTimes = dungeonTargeted
      ? null
      : this.repository.findRecordedGuildDungeonVoteTimes(
          guildId,
          startMs,
          Math.min(endMs, Date.now()),
        );
    const dungeon =
      dungeonTargeted || recordedDungeonTimes?.size
        ? this.buildGuildDungeonOccurrences(guildId, startMs, endMs).filter(
            ({ spawnTime }) => dungeonTargeted || recordedDungeonTimes?.has(spawnTime),
          )
        : [];
    const unique = new Map<string, VoteOccurrence>();
    [...current, ...history, ...fixed, ...dungeon].forEach((occurrence) =>
      unique.set(this.voteKey(occurrence), occurrence),
    );
    return [...unique.values()].sort((a, b) => a.spawnTime - b.spawnTime);
  }

  public toggleParticipation(
    userId: number,
    guildId: number,
    input: ParticipationToggleInput,
    actorContext?: { deputyId?: number; actorUserId?: number; actorNickname?: string },
  ): boolean {
    const actor = this.requireActiveActor(userId, guildId);
    this.validateInput(input);
    const invasionServer = this.resolveInvasionServer(guildId, input.type, input);
    const definition = this.bossesService
      .getDefinitionsByKey(guildId, input)
      .find((candidate) =>
        this.occurrenceExists(guildId, candidate, invasionServer, input.spawnTime),
      );
    if (!definition) {
      throw new AppError('SCHEDULE_NOT_FOUND', '참여할 보스 일정을 찾을 수 없습니다.', 404);
    }
    if (!this.repository.findTargetDefinitionIds(guildId).includes(definition.id)) {
      throw new AppError('PARTICIPATION_NOT_TARGET', '참여 대상 보스가 아닙니다.', 403);
    }
    const voteKey = scheduleVoteKey({ ...input, invasionServer });
    if (this.repository.isVoteClosed(guildId, voteKey)) {
      throw new AppError('PARTICIPATION_CLOSED', '참여가 마감된 일정입니다.', 409);
    }
    return this.repository.toggleParticipation(
      { ...actor, ...actorContext },
      voteKey,
      input.boss,
      input.spawnTime,
      input.characterKey ?? `MAIN:${userId}`,
    );
  }

  private resolveInput(guildId: number, input: ScheduleInput): ResolvedScheduleInput {
    this.validateInput(input);
    if (input.type === '고정') {
      throw new AppError(
        'SCHEDULE_FIXED_NOT_STORED',
        '고정 일정은 서버에 직접 저장하지 않습니다.',
        422,
      );
    }
    const definition = this.bossesService.getDefinition(guildId, input);
    if (!definition) throw new AppError('BOSS_NOT_FOUND', '등록된 보스를 찾을 수 없습니다.', 404);
    if (input.bossDefinitionId !== undefined && input.bossDefinitionId !== definition.id) {
      throw new AppError(
        'BOSS_DEFINITION_MISMATCH',
        '보스 정의 ID가 일정 정보와 일치하지 않습니다.',
        422,
      );
    }
    return {
      ...input,
      bossDefinitionId: definition.id,
      invasionServer: this.resolveInvasionServer(guildId, definition.type, input),
    };
  }

  private resolveInvasionServer(guildId: number, type: string, key: ScheduleKey): number | null {
    return this.invasionServersService.resolveScheduleServer(guildId, type, key.invasionServer);
  }

  private requireCooldownDefinition(
    guildId: number,
    key: { type: string; region: string; boss: string },
  ): BossDefinition {
    const definition = this.bossesService.getDefinition(guildId, key);
    if (!definition) throw new AppError('BOSS_NOT_FOUND', '등록된 보스를 찾을 수 없습니다.', 404);
    if (definition.type === '고정' || definition.cooldownHours <= 0) {
      throw new AppError('BOSS_COOLDOWN_MISSING', '보스 쿨타임이 설정되지 않았습니다.', 422);
    }
    return definition;
  }

  private occurrenceExists(
    guildId: number,
    definition: BossDefinition,
    invasionServer: number | null,
    spawnTime: number,
  ): boolean {
    if (definition.type !== '고정') {
      return (
        this.repository.findByDefinition(guildId, definition.id, invasionServer)?.spawnTime ===
        spawnTime
      );
    }
    if (isGuildDungeon(definition)) {
      return this.buildGuildDungeonOccurrences(guildId, spawnTime, spawnTime).length > 0;
    }
    if (!definition.timeText || !definition.days) return false;
    const seoul = new Date(spawnTime + 9 * 3_600_000);
    const [hour, minute, second] = definition.timeText.split(':').map(Number);
    return (
      definition.days.split(',').includes(DAY_LABELS[seoul.getUTCDay()] ?? '') &&
      seoul.getUTCHours() === hour &&
      seoul.getUTCMinutes() === minute &&
      seoul.getUTCSeconds() === (second ?? 0)
    );
  }

  private buildGuildDungeonOccurrences(
    guildId: number,
    startMs: number,
    endMs: number,
  ): VoteOccurrence[] {
    const now = Date.now();
    return this.repository
      .findGuildDungeonPeriods(guildId, startMs, endMs)
      .flatMap((period) =>
        this.buildFixedOccurrences(
          [{ ...GUILD_DUNGEON_KEY, timeText: period.timeText, days: period.days }],
          Math.max(startMs, period.effectiveAt),
          Math.min(endMs, period.effectiveUntil === null ? endMs : period.effectiveUntil - 1),
        ).map((occurrence) => ({ ...occurrence, isHistory: occurrence.spawnTime <= now })),
      );
  }

  private buildFixedOccurrences(
    definitions: FixedRule[],
    startMs: number,
    endMs: number,
  ): VoteOccurrence[] {
    const startSeoul = new Date(startMs + 9 * 3_600_000);
    const endSeoul = new Date(endMs + 9 * 3_600_000);
    const firstDay = Date.UTC(
      startSeoul.getUTCFullYear(),
      startSeoul.getUTCMonth(),
      startSeoul.getUTCDate(),
    );
    const lastDay = Date.UTC(
      endSeoul.getUTCFullYear(),
      endSeoul.getUTCMonth(),
      endSeoul.getUTCDate(),
    );
    const occurrences: VoteOccurrence[] = [];
    for (let day = firstDay; day <= lastDay; day += 24 * 3_600_000) {
      const date = new Date(day);
      const dayLabel = DAY_LABELS[date.getUTCDay()] ?? '';
      definitions.forEach((definition) => {
        if (!definition.timeText || !definition.days?.split(',').includes(dayLabel)) return;
        const [hour, minute, second = 0] = definition.timeText.split(':').map(Number);
        const spawnTime = Date.UTC(
          date.getUTCFullYear(),
          date.getUTCMonth(),
          date.getUTCDate(),
          hour - 9,
          minute,
          second,
        );
        if (spawnTime < startMs || spawnTime > endMs) return;
        occurrences.push({
          id: null,
          type: definition.type,
          region: definition.region,
          boss: definition.boss,
          invasionServer: null,
          invasionServerName: null,
          spawnTime,
          isFixed: true,
          isHistory: false,
        });
      });
    }
    return occurrences;
  }

  private voteKey(occurrence: VoteOccurrence): string {
    return scheduleVoteKey(occurrence);
  }

  private bossKey(definition: { type: string; region: string; boss: string }): string {
    return `${definition.type}|${definition.region}|${definition.boss}`;
  }

  private validateInput(input: ScheduleInput): void {
    if (
      !input.type.trim() ||
      !input.region.trim() ||
      !input.boss.trim() ||
      [input.type, input.region, input.boss].some((value) => value.includes('|')) ||
      !Number.isSafeInteger(input.spawnTime) ||
      input.spawnTime < 0 ||
      input.spawnTime > MAX_EPOCH_MS
    ) {
      throw new AppError('SCHEDULE_INVALID', '보스 일정 정보를 확인해 주세요.', 422);
    }
  }

  private requireActiveActor(userId: number, guildId: number): ScheduleActor {
    const actor = this.repository.findActor(userId, guildId);
    if (!actor || !actor.isActive) throw new AppError('UNAUTHORIZED', '인증이 필요합니다.', 401);
    return actor;
  }

  private requireManager(userId: number, guildId: number): ScheduleActor {
    const actor = this.requireActiveActor(userId, guildId);
    if (actor.role !== 'MASTER' && actor.role !== 'ADMIN') {
      throw new AppError('FORBIDDEN', '보스 일정 관리 권한이 없습니다.', 403);
    }
    return actor;
  }

  private historyCutoff(): number {
    return Date.now() - this.retentionDays * 24 * 3_600_000;
  }
}
