import { AppError } from '../../shared/errors/app-error';
import { InvasionServersRepository } from './invasion-servers.repository';
import {
  DEFAULT_INVASION_SERVER_SLOT,
  INVASION_SERVER_NAME_MAX_LENGTH,
  INVASION_TYPE,
  MAX_INVASION_SERVER_SLOT,
  MIN_INVASION_SERVER_SLOT,
  type InvasionServer,
  type InvasionServerActor,
} from './invasion-servers.types';

const isUniqueConstraintError = (error: unknown): boolean =>
  error instanceof Error && error.message.includes('UNIQUE constraint failed');

export class InvasionServersService {
  public constructor(private readonly repository: InvasionServersRepository) {}

  public getServers(userId: number, guildId: number): InvasionServer[] {
    this.requireActiveActor(userId, guildId);
    return this.listServers(guildId);
  }

  /** Server list for other modules that already authorized the caller. */
  public listServers(guildId: number): InvasionServer[] {
    this.repository.ensureDefault(guildId);
    return this.repository.findAll(guildId);
  }

  public createServer(userId: number, guildId: number, name: string): InvasionServer {
    const actor = this.requireManager(userId, guildId);
    const normalized = this.normalizeName(name);
    const servers = this.listServers(guildId);
    const usedSlots = new Set(servers.map((server) => server.slot));
    let slot: number | undefined;
    for (
      let candidate = MIN_INVASION_SERVER_SLOT;
      candidate <= MAX_INVASION_SERVER_SLOT;
      candidate += 1
    ) {
      if (!usedSlots.has(candidate)) {
        slot = candidate;
        break;
      }
    }
    if (slot === undefined) {
      throw new AppError(
        'INVASION_SERVER_LIMIT',
        `침공 서버는 최대 ${MAX_INVASION_SERVER_SLOT}개까지 등록할 수 있습니다.`,
        409,
      );
    }
    this.assertNameAvailable(servers, normalized);
    this.runUnique(() => this.repository.create(actor, slot, normalized));
    return { slot, name: normalized };
  }

  public renameServer(userId: number, guildId: number, slot: number, name: string): InvasionServer {
    const actor = this.requireManager(userId, guildId);
    const normalized = this.normalizeName(name);
    const servers = this.listServers(guildId);
    const server = this.requireServer(servers, slot);
    if (server.name === normalized) return server;
    this.assertNameAvailable(servers, normalized);
    this.runUnique(() => this.repository.rename(actor, server, normalized));
    return { slot, name: normalized };
  }

  public deleteServer(userId: number, guildId: number, slot: number): void {
    const actor = this.requireManager(userId, guildId);
    if (slot === DEFAULT_INVASION_SERVER_SLOT) {
      throw new AppError(
        'INVASION_SERVER_DEFAULT_REQUIRED',
        '기본 침공 서버는 삭제할 수 없습니다. 이름만 변경할 수 있습니다.',
        409,
      );
    }
    const server = this.requireServer(this.listServers(guildId), slot);
    this.repository.delete(actor, server);
  }

  /**
   * Resolves the stored invasion server of a schedule input. Invasion bosses
   * default to server 1 so clients without server selection keep working;
   * other bosses must not name a server.
   */
  public resolveScheduleServer(
    guildId: number,
    type: string,
    invasionServer: number | null | undefined,
  ): number | null {
    if (type !== INVASION_TYPE) {
      if (invasionServer !== undefined && invasionServer !== null) {
        throw new AppError(
          'INVASION_SERVER_NOT_ALLOWED',
          '침공 보스만 침공 서버를 선택할 수 있습니다.',
          422,
        );
      }
      return null;
    }
    const slot = invasionServer ?? DEFAULT_INVASION_SERVER_SLOT;
    this.requireServer(this.listServers(guildId), slot);
    return slot;
  }

  private requireServer(servers: InvasionServer[], slot: number): InvasionServer {
    const server = servers.find((candidate) => candidate.slot === slot);
    if (!server) {
      throw new AppError('INVASION_SERVER_NOT_FOUND', '침공 서버를 찾을 수 없습니다.', 404);
    }
    return server;
  }

  private normalizeName(name: string): string {
    const normalized = name.trim();
    if (
      normalized.length < 1 ||
      [...normalized].length > INVASION_SERVER_NAME_MAX_LENGTH ||
      normalized.includes('|')
    ) {
      throw new AppError(
        'INVASION_SERVER_NAME_INVALID',
        `침공 서버 이름은 1~${INVASION_SERVER_NAME_MAX_LENGTH}자로 입력해 주세요.`,
        422,
      );
    }
    return normalized;
  }

  private assertNameAvailable(servers: InvasionServer[], name: string): void {
    if (servers.some((server) => server.name === name)) {
      throw this.duplicatedName();
    }
  }

  private runUnique(operation: () => void): void {
    try {
      operation();
    } catch (error) {
      if (isUniqueConstraintError(error)) throw this.duplicatedName();
      throw error;
    }
  }

  private duplicatedName(): AppError {
    return new AppError(
      'INVASION_SERVER_NAME_DUPLICATED',
      '이미 사용 중인 침공 서버 이름입니다.',
      409,
    );
  }

  private requireActiveActor(userId: number, guildId: number): InvasionServerActor {
    const actor = this.repository.findActor(userId, guildId);
    if (!actor || !actor.isActive) throw new AppError('UNAUTHORIZED', '인증이 필요합니다.', 401);
    return actor;
  }

  private requireManager(userId: number, guildId: number): InvasionServerActor {
    const actor = this.requireActiveActor(userId, guildId);
    if (actor.role !== 'MASTER' && actor.role !== 'ADMIN') {
      throw new AppError('FORBIDDEN', '침공 서버 관리 권한이 없습니다.', 403);
    }
    return actor;
  }
}
