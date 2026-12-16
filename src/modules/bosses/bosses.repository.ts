import type Database from 'better-sqlite3';

import type { UserRole } from '../auth/auth.types';
import type { DefaultBossDefinition } from './bosses.constants';
import type { BossActor, BossCatalogSyncResult, BossDefinition, BossKey } from './bosses.types';

interface ActorRow {
  id: number;
  guild_id: number;
  role: UserRole;
  is_active: number;
}

interface BossRow {
  id: number;
  guild_id: number;
  type: string;
  region: string;
  boss: string;
  cooldown_hours: number;
  time_text: string | null;
  days: string | null;
  color: string | null;
  sort_order: number;
  effective_at?: number | null;
}

const mapBoss = (row: BossRow): BossDefinition => ({
  id: row.id,
  guildId: row.guild_id,
  type: row.type,
  region: row.region,
  boss: row.boss,
  cooldownHours: row.cooldown_hours,
  timeText: row.time_text,
  days: row.days,
  color: row.color,
  sortOrder: row.sort_order,
  ...(row.effective_at == null ? {} : { effectiveAt: row.effective_at }),
});

// Fixed events share a name across several times (for example two world boss
// slots), so their time is part of the identity. Every other boss is
// identified by type, region and name alone.
const catalogKey = (definition: {
  type: string;
  region: string;
  boss: string;
  timeText: string | null;
}): string =>
  JSON.stringify([
    definition.type,
    definition.region,
    definition.boss,
    definition.type === '고정' ? (definition.timeText ?? '') : '',
  ]);

export class BossesRepository {
  public constructor(private readonly db: Database.Database) {}

  public findActor(userId: number, guildId: number): BossActor | null {
    const row = this.db
      .prepare('SELECT id, guild_id, role, is_active FROM users WHERE id = ? AND guild_id = ?')
      .get(userId, guildId) as ActorRow | undefined;
    if (!row) return null;
    return {
      id: row.id,
      guildId: row.guild_id,
      role: row.role,
      isActive: row.is_active === 1,
    };
  }

  public syncAllCatalogs(
    catalog: readonly DefaultBossDefinition[],
    version: string,
  ): BossCatalogSyncResult[] {
    return this.db
      .transaction(() => {
        const guilds = this.db.prepare('SELECT id FROM guilds ORDER BY id').all() as {
          id: number;
        }[];
        return guilds
          .map(({ id }) => this.syncCatalog(id, catalog, version))
          .filter((result): result is BossCatalogSyncResult => result !== null);
      })
      .immediate();
  }

  /**
   * Makes the guild's boss definitions match the server catalog. Existing rows
   * keep their ids (schedules reference them); missing bosses are added,
   * changed fields are overwritten and rows outside the catalog are deleted,
   * which cascades to their current schedules. Returns null when the guild is
   * already on this catalog version.
   */
  public syncCatalog(
    guildId: number,
    catalog: readonly DefaultBossDefinition[],
    version: string,
  ): BossCatalogSyncResult | null {
    if (this.findSyncedVersion(guildId) === version) return null;

    return this.db
      .transaction(() => {
        if (this.findSyncedVersion(guildId) === version) return null;

        const rows = this.db
          .prepare(
            `
            SELECT id, guild_id, type, region, boss, cooldown_hours, time_text, days, color, sort_order
            FROM boss_definitions AS d
            WHERE guild_id = ? AND NOT EXISTS (
              SELECT 1 FROM guild_dungeon_schedule_revisions AS r WHERE r.boss_definition_id = d.id
            )
            ORDER BY id ASC
          `,
          )
          .all(guildId) as BossRow[];
        const rowsByKey = new Map<string, BossRow[]>();
        rows.forEach((row) => {
          const key = catalogKey({
            type: row.type,
            region: row.region,
            boss: row.boss,
            timeText: row.time_text,
          });
          rowsByKey.set(key, [...(rowsByKey.get(key) ?? []), row]);
        });

        const update = this.db.prepare(
          `
          UPDATE boss_definitions
          SET cooldown_hours = ?, time_text = ?, days = ?, color = ?, sort_order = ?,
              updated_at = CURRENT_TIMESTAMP
          WHERE guild_id = ? AND id = ?
        `,
        );
        const insert = this.db.prepare(
          `
          INSERT INTO boss_definitions (
            guild_id, type, region, boss, cooldown_hours, time_text, days, color, sort_order
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
        );
        const keptIds = new Set<number>();
        const schedules = this.db
          .prepare(
            `SELECT id, boss_definition_id, invasion_server FROM boss_schedules
           WHERE guild_id = ? ORDER BY created_at DESC, id DESC`,
          )
          .all(guildId) as Array<{
          id: number;
          boss_definition_id: number;
          invasion_server: number;
        }>;
        // The first schedule encountered for a key and invasion server is the
        // last registered one. Each invasion server keeps its own current schedule.
        const rowsById = new Map(rows.map((row) => [row.id, row]));
        const latestSchedulesByKey = new Map<string, Map<number, (typeof schedules)[number]>>();
        for (const schedule of schedules) {
          const row = rowsById.get(schedule.boss_definition_id);
          if (!row) continue;
          const key = catalogKey({ ...row, timeText: row.time_text });
          const byServer = latestSchedulesByKey.get(key) ?? new Map();
          if (!byServer.has(schedule.invasion_server)) {
            byServer.set(schedule.invasion_server, schedule);
          }
          latestSchedulesByKey.set(key, byServer);
        }
        const removeCurrentSchedule = this.db.prepare(
          `DELETE FROM boss_schedules
           WHERE guild_id = ? AND boss_definition_id = ? AND invasion_server = ?`,
        );
        const moveCurrentSchedule = this.db.prepare(
          'UPDATE boss_schedules SET boss_definition_id = ? WHERE guild_id = ? AND id = ?',
        );
        let addedCount = 0;
        let updatedCount = 0;

        catalog.forEach((definition, sortOrder) => {
          const key = catalogKey(definition);
          const existing = rowsByKey.get(key)?.shift();
          if (!existing) {
            insert.run(
              guildId,
              definition.type,
              definition.region,
              definition.boss,
              definition.cooldownHours,
              definition.timeText,
              definition.days,
              definition.color,
              sortOrder,
            );
            addedCount += 1;
            return;
          }
          keptIds.add(existing.id);
          latestSchedulesByKey.get(key)?.forEach((latestSchedule) => {
            if (latestSchedule.boss_definition_id === existing.id) return;
            removeCurrentSchedule.run(guildId, existing.id, latestSchedule.invasion_server);
            moveCurrentSchedule.run(existing.id, guildId, latestSchedule.id);
          });
          if (
            existing.cooldown_hours !== definition.cooldownHours ||
            existing.time_text !== definition.timeText ||
            existing.days !== definition.days ||
            existing.color !== definition.color ||
            existing.sort_order !== sortOrder
          ) {
            update.run(
              definition.cooldownHours,
              definition.timeText,
              definition.days,
              definition.color,
              sortOrder,
              guildId,
              existing.id,
            );
            updatedCount += 1;
          }
        });

        const remove = this.db.prepare(
          'DELETE FROM boss_definitions WHERE guild_id = ? AND id = ?',
        );
        const removedRows = rows.filter((row) => !keptIds.has(row.id));
        removedRows.forEach((row) => remove.run(guildId, row.id));

        // Keep the legacy seed marker consistent for code that still reads it.
        this.db
          .prepare('INSERT OR IGNORE INTO boss_definition_seed_state (guild_id) VALUES (?)')
          .run(guildId);
        this.db
          .prepare(
            `
            INSERT INTO boss_catalog_sync_state (
              guild_id, catalog_version, added_count, updated_count, deleted_count
            )
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(guild_id) DO UPDATE SET
              catalog_version = excluded.catalog_version,
              added_count = excluded.added_count,
              updated_count = excluded.updated_count,
              deleted_count = excluded.deleted_count,
              synced_at = CURRENT_TIMESTAMP
          `,
          )
          .run(guildId, version, addedCount, updatedCount, removedRows.length);

        return {
          guildId,
          addedCount,
          updatedCount,
          deletedCount: removedRows.length,
        };
      })
      .immediate();
  }

  public findAll(guildId: number): BossDefinition[] {
    const rows = this.db
      .prepare(
        `
          SELECT id, guild_id, type, region, boss, cooldown_hours, time_text, days, color, sort_order, effective_at
          FROM boss_definition_periods
          WHERE guild_id = ? AND effective_until IS NULL
          ORDER BY sort_order ASC, id ASC
        `,
      )
      .all(guildId) as BossRow[];
    return rows.map(mapBoss);
  }

  public findByKey(guildId: number, key: BossKey): BossDefinition | null {
    return this.findAllByKey(guildId, key)[0] ?? null;
  }

  public findAllByKey(guildId: number, key: BossKey): BossDefinition[] {
    const rows = this.db
      .prepare(
        `
          SELECT id, guild_id, type, region, boss, cooldown_hours, time_text, days, color, sort_order, effective_at
          FROM boss_definition_periods
          WHERE guild_id = ? AND effective_until IS NULL AND type = ? AND region = ? AND boss = ?
          ORDER BY id ASC
        `,
      )
      .all(guildId, key.type, key.region, key.boss) as BossRow[];
    return rows.map(mapBoss);
  }

  private findSyncedVersion(guildId: number): string | null {
    const row = this.db
      .prepare('SELECT catalog_version FROM boss_catalog_sync_state WHERE guild_id = ?')
      .get(guildId) as { catalog_version: string } | undefined;
    return row?.catalog_version ?? null;
  }
}
