import { AppError } from '../../shared/errors/app-error';
import { BOSS_CATALOG_VERSION, DEFAULT_BOSS_DEFINITIONS } from './bosses.constants';
import { BossesRepository } from './bosses.repository';
import type { BossActor, BossCatalogSyncResult, BossDefinition, BossKey } from './bosses.types';

export const BOSS_CATALOG_MANAGED_MESSAGE = '보스 목록은 서버에서 관리합니다.';

export class BossesService {
  public constructor(private readonly repository: BossesRepository) {}

  public getDefinitions(userId: number, guildId: number): BossDefinition[] {
    this.requireActiveActor(userId, guildId);
    this.ensureDefinitions(guildId);
    return this.repository.findAll(guildId);
  }

  /** Brings the guild onto the current server catalog when its version is behind. */
  public ensureDefinitions(guildId: number): BossCatalogSyncResult | null {
    return this.repository.syncCatalog(guildId, DEFAULT_BOSS_DEFINITIONS, BOSS_CATALOG_VERSION);
  }

  /** Synchronizes every guild; run once at startup. Returns only guilds that changed. */
  public syncAllGuilds(): BossCatalogSyncResult[] {
    return this.repository.syncAllCatalogs(DEFAULT_BOSS_DEFINITIONS, BOSS_CATALOG_VERSION);
  }

  public getDefinition(guildId: number, key: BossKey): BossDefinition | null {
    this.ensureDefinitions(guildId);
    return this.repository.findByKey(guildId, key);
  }

  public getDefinitionsByKey(guildId: number, key: BossKey): BossDefinition[] {
    this.ensureDefinitions(guildId);
    return this.repository.findAllByKey(guildId, key);
  }

  /** Boss create, delete, reorder and reset are no longer available to guilds. */
  public rejectCatalogMutation(): never {
    throw new AppError('BOSS_CATALOG_MANAGED', BOSS_CATALOG_MANAGED_MESSAGE, 409);
  }

  private requireActiveActor(userId: number, guildId: number): BossActor {
    const actor = this.repository.findActor(userId, guildId);
    if (!actor || !actor.isActive) throw new AppError('UNAUTHORIZED', '인증이 필요합니다.', 401);
    return actor;
  }
}
