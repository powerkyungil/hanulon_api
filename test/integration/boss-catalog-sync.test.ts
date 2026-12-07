import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';

import { runMigrations } from '../../src/infrastructure/db/migration-runner';
import {
  BOSS_CATALOG_VERSION,
  DEFAULT_BOSS_DEFINITIONS,
  type DefaultBossDefinition,
} from '../../src/modules/bosses/bosses.constants';
import { BossesRepository } from '../../src/modules/bosses/bosses.repository';
import { BossesService } from '../../src/modules/bosses/bosses.service';

const MIGRATION_DIRECTORY = join(process.cwd(), 'src/infrastructure/db/migrations');
const openDatabases: Database.Database[] = [];

afterEach(() => {
  openDatabases.splice(0).forEach((db) => db.close());
});

interface DefinitionRow {
  id: number;
  type: string;
  region: string;
  boss: string;
  cooldown_hours: number;
  time_text: string | null;
  days: string | null;
  color: string | null;
  sort_order: number;
}

const createDatabase = (...guildIds: number[]) => {
  const db = new Database(':memory:');
  openDatabases.push(db);
  db.pragma('foreign_keys = ON');
  runMigrations(db, MIGRATION_DIRECTORY);
  guildIds.forEach((id) =>
    db.prepare('INSERT INTO guilds (id, name) VALUES (?, ?)').run(id, `길드 ${id}`),
  );
  const repository = new BossesRepository(db);
  return { db, repository, service: new BossesService(repository) };
};

const definitions = (db: Database.Database, guildId: number) =>
  db
    .prepare(
      `
        SELECT id, type, region, boss, cooldown_hours, time_text, days, color, sort_order
        FROM boss_definitions WHERE guild_id = ? ORDER BY sort_order, id
      `,
    )
    .all(guildId) as DefinitionRow[];

const asCatalog = (rows: DefinitionRow[]) =>
  rows.map((row) => ({
    type: row.type,
    region: row.region,
    boss: row.boss,
    cooldownHours: row.cooldown_hours,
    timeText: row.time_text,
    days: row.days,
    color: row.color,
  }));

const expectedCatalog = DEFAULT_BOSS_DEFINITIONS.map((definition) => ({ ...definition }));

const idOf = (db: Database.Database, guildId: number, type: string, boss: string) =>
  (
    db
      .prepare('SELECT id FROM boss_definitions WHERE guild_id = ? AND type = ? AND boss = ?')
      .get(guildId, type, boss) as { id: number }
  ).id;

const insertDefinition = (
  db: Database.Database,
  guildId: number,
  values: { type: string; region: string; boss: string; cooldown: number; sortOrder: number },
) =>
  Number(
    db
      .prepare(
        `
          INSERT INTO boss_definitions (guild_id, type, region, boss, cooldown_hours, sort_order)
          VALUES (?, ?, ?, ?, ?, ?)
        `,
      )
      .run(guildId, values.type, values.region, values.boss, values.cooldown, values.sortOrder)
      .lastInsertRowid,
  );

const insertSchedule = (
  db: Database.Database,
  guildId: number,
  definitionId: number,
  createdAt = '2026-12-07 00:00:00',
) =>
  db
    .prepare(
      `
        INSERT INTO boss_schedules (guild_id, boss_definition_id, spawn_time, created_by, created_at)
        VALUES (?, ?, ?, 1, ?)
      `,
    )
    .run(guildId, definitionId, 1_900_000_000_000 + definitionId, createdAt).lastInsertRowid;

const scheduleDefinitionIds = (db: Database.Database, guildId: number) =>
  (
    db
      .prepare('SELECT boss_definition_id FROM boss_schedules WHERE guild_id = ? ORDER BY 1')
      .all(guildId) as Array<{ boss_definition_id: number }>
  ).map((row) => row.boss_definition_id);

describe('server boss catalog sync', () => {
  it('adds the whole catalog in server order for a guild without definitions', () => {
    const { db, service } = createDatabase(11);

    expect(service.ensureDefinitions(11)).toEqual({
      guildId: 11,
      addedCount: DEFAULT_BOSS_DEFINITIONS.length,
      updatedCount: 0,
      deletedCount: 0,
    });

    const rows = definitions(db, 11);
    expect(asCatalog(rows)).toEqual(expectedCatalog);
    expect(rows.map((row) => row.sort_order)).toEqual(rows.map((_, index) => index));
    expect(
      rows
        .filter((row) => row.type === '고정' && row.boss === '월드 보스')
        .map((row) => row.time_text),
    ).toEqual(['12:00:00', '20:00:00']);
  });

  it('overwrites changed fields, keeps ids, deletes non-catalog rows and cascades their schedules', () => {
    const { db, repository, service } = createDatabase(2);
    // Simulate a guild that customized the old, editable list.
    repository.syncCatalog(2, DEFAULT_BOSS_DEFINITIONS, 'old-version');
    const parbaId = idOf(db, 2, '본섭', '파르바');
    const tyrId = idOf(db, 2, '침공', '티르');
    db.prepare(
      `UPDATE boss_definitions SET cooldown_hours = 7, color = '#123456', sort_order = 999 WHERE id = ?`,
    ).run(parbaId);
    db.prepare(
      `UPDATE boss_definitions SET days = '월' WHERE guild_id = 2 AND type = '고정' AND boss = '니다 닻'`,
    ).run();
    db.prepare('DELETE FROM boss_definitions WHERE id = ?').run(tyrId);
    const customId = insertDefinition(db, 2, {
      type: '본섭',
      region: '길드 지역',
      boss: '길드 보스',
      cooldown: 5,
      sortOrder: 0,
    });
    const duplicateParbaId = insertDefinition(db, 2, {
      type: '본섭',
      region: '요툰하임',
      boss: '파르바',
      cooldown: 12,
      sortOrder: 1,
    });
    db.prepare(
      `UPDATE boss_definitions SET time_text = '12:30:00'
       WHERE guild_id = 2 AND type = '고정' AND boss = '월드 보스' AND time_text = '12:00:00'`,
    ).run();
    const customWorldBossId = idOf(db, 2, '고정', '월드 보스');
    const olderSchedule = insertSchedule(db, 2, parbaId);
    insertSchedule(db, 2, customId);
    const newestSchedule = insertSchedule(db, 2, duplicateParbaId);

    const result = service.ensureDefinitions(2);

    expect(result).toMatchObject({ guildId: 2, addedCount: 2, deletedCount: 3 });
    expect(result?.updatedCount).toBeGreaterThanOrEqual(2);
    const rows = definitions(db, 2);
    expect(asCatalog(rows)).toEqual(expectedCatalog);
    // The original row keeps its id; the duplicate, custom boss and customized
    // fixed time are removed.
    expect(idOf(db, 2, '본섭', '파르바')).toBe(parbaId);
    const ids = new Set(rows.map((row) => row.id));
    expect([customId, duplicateParbaId, customWorldBossId].some((id) => ids.has(id))).toBe(false);
    expect(scheduleDefinitionIds(db, 2)).toEqual([parbaId]);
    expect(
      db.prepare('SELECT id, spawn_time FROM boss_schedules WHERE guild_id = 2').get(),
    ).toEqual({ id: newestSchedule, spawn_time: 1_900_000_000_000 + duplicateParbaId });
    expect(
      db.prepare('SELECT id FROM boss_schedules WHERE id = ?').get(olderSchedule),
    ).toBeUndefined();
    expect(
      db.prepare('SELECT COUNT(*) AS count FROM schedule_history WHERE guild_id = 2').get(),
    ).toEqual({ count: 3 });
    expect(
      db
        .prepare(
          'SELECT catalog_version, deleted_count FROM boss_catalog_sync_state WHERE guild_id = 2',
        )
        .get(),
    ).toEqual({ catalog_version: BOSS_CATALOG_VERSION, deleted_count: 3 });
  });

  it('moves the only current schedule and prefers registration time over id or spawn time', () => {
    const { db, repository, service } = createDatabase(4);
    repository.syncCatalog(4, DEFAULT_BOSS_DEFINITIONS, 'old-version');
    const originals = new Map(
      definitions(db, 4)
        .filter((row) => row.type === '본섭')
        .map((row) => [row.boss, row]),
    );
    const parba = originals.get('파르바')!;
    const odin = originals.get('오딘')!;
    const duplicate = (row: DefinitionRow) =>
      insertDefinition(db, 4, {
        type: row.type,
        region: row.region,
        boss: row.boss,
        cooldown: row.cooldown_hours,
        sortOrder: row.sort_order,
      });
    const movedSchedule = insertSchedule(db, 4, duplicate(parba));
    const latestSchedule = insertSchedule(db, 4, odin.id, '2026-12-07 02:00:00');
    insertSchedule(db, 4, duplicate(odin), '2026-12-07 01:00:00');

    expect(service.ensureDefinitions(4)).toMatchObject({ deletedCount: 2 });
    expect(
      db
        .prepare('SELECT id, boss_definition_id FROM boss_schedules WHERE guild_id = 4 ORDER BY id')
        .all(),
    ).toEqual([
      { id: movedSchedule, boss_definition_id: parba.id },
      { id: latestSchedule, boss_definition_id: odin.id },
    ]);
  });

  it('rolls back completed guilds if startup catalog sync fails for a later guild', () => {
    const { db, service } = createDatabase(4, 5);
    db.exec(`CREATE TRIGGER fail_catalog_sync BEFORE INSERT ON boss_catalog_sync_state
      WHEN NEW.guild_id = 5 BEGIN SELECT RAISE(ABORT, 'fixture failure'); END`);

    expect(() => service.syncAllGuilds()).toThrow('fixture failure');
    expect(db.prepare('SELECT * FROM boss_catalog_sync_state').all()).toEqual([]);
    expect(db.prepare('SELECT * FROM boss_definitions').all()).toEqual([]);
    db.exec('DROP TRIGGER fail_catalog_sync');
    expect(service.syncAllGuilds().map(({ guildId }) => guildId)).toEqual([1, 4, 5]);
  });

  it('is a no-op on repeated runs of the same catalog version', () => {
    const { db, service } = createDatabase(3);
    service.syncAllGuilds();
    const before = definitions(db, 3);
    db.prepare(
      `UPDATE boss_definitions SET cooldown_hours = 1 WHERE guild_id = 3 AND boss = '오딘'`,
    ).run();

    expect(service.ensureDefinitions(3)).toBeNull();
    expect(service.syncAllGuilds()).toEqual([]);
    // Same version: a later manual DB change is left until the next catalog version.
    expect(
      definitions(db, 3)
        .filter((row) => row.boss === '오딘')
        .map((row) => row.cooldown_hours),
    ).toEqual([1, 1]);
    expect(definitions(db, 3).map((row) => row.id)).toEqual(before.map((row) => row.id));
  });

  it('re-synchronizes every guild when the catalog version changes', () => {
    const { db, repository, service } = createDatabase(14, 15);
    expect(service.syncAllGuilds().map((result) => result.guildId)).toEqual([1, 14, 15]);
    const odinId = idOf(db, 14, '본섭', '오딘');

    const nextCatalog: DefaultBossDefinition[] = [
      ...DEFAULT_BOSS_DEFINITIONS.filter((definition) => definition.boss !== '미미르').map(
        (definition) =>
          definition.boss === '오딘' ? { ...definition, cooldownHours: 96 } : definition,
      ),
      {
        type: '본섭',
        region: '새 구역',
        boss: '새 보스',
        cooldownHours: 24,
        timeText: null,
        days: null,
        color: '#AABBCC',
      },
    ];
    [14, 15].forEach((guildId) => repository.syncCatalog(guildId, nextCatalog, 'next-version'));

    [14, 15].forEach((guildId) => {
      expect(asCatalog(definitions(db, guildId))).toEqual(nextCatalog);
    });
    expect(idOf(db, 14, '본섭', '오딘')).toBe(odinId);
    expect(repository.syncCatalog(14, nextCatalog, 'next-version')).toBeNull();
  });
});
