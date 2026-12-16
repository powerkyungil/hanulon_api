import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';

import { runMigrations } from '../../src/infrastructure/db/migration-runner';

const MIGRATION_DIRECTORY = join(process.cwd(), 'src/infrastructure/db/migrations');
const INVASION_SERVER_MIGRATION = '034_invasion_servers.sql';

const openDatabases: Database.Database[] = [];
const tempDirectories: string[] = [];

afterEach(() => {
  openDatabases.splice(0).forEach((db) => db.close());
  tempDirectories.splice(0).forEach((directory) => rmSync(directory, { recursive: true }));
});

const createDatabaseBefore034 = () => {
  const directory = mkdtempSync(join(tmpdir(), 'odin-invasion-migration-'));
  tempDirectories.push(directory);
  readdirSync(MIGRATION_DIRECTORY)
    .filter((fileName) => fileName.endsWith('.sql') && fileName < INVASION_SERVER_MIGRATION)
    .forEach((fileName) =>
      copyFileSync(join(MIGRATION_DIRECTORY, fileName), join(directory, fileName)),
    );
  const db = new Database(':memory:');
  openDatabases.push(db);
  db.pragma('foreign_keys = ON');
  runMigrations(db, directory);
  const apply034 = () => {
    copyFileSync(
      join(MIGRATION_DIRECTORY, INVASION_SERVER_MIGRATION),
      join(directory, INVASION_SERVER_MIGRATION),
    );
    runMigrations(db, directory);
  };
  return { db, apply034 };
};

describe('invasion server migration', () => {
  it('assigns every existing invasion schedule, history row and delivery to server 1', () => {
    const { db, apply034 } = createDatabaseBefore034();
    db.prepare('INSERT INTO guilds (id, name) VALUES (?, ?)').run(7, '이관 길드');
    const insertDefinition = db.prepare(
      `INSERT INTO boss_definitions (guild_id, type, region, boss, cooldown_hours)
       VALUES (7, ?, '요툰하임', '파르바', 12)`,
    );
    const invasionId = Number(insertDefinition.run('침공').lastInsertRowid);
    const mainId = Number(insertDefinition.run('본섭').lastInsertRowid);
    const insertSchedule = db.prepare(
      `INSERT INTO boss_schedules (guild_id, boss_definition_id, spawn_time, created_by)
       VALUES (7, ?, ?, 1)`,
    );
    const invasionScheduleId = Number(insertSchedule.run(invasionId, 1_000).lastInsertRowid);
    insertSchedule.run(mainId, 2_000);
    db.prepare(
      `INSERT INTO participation_states (guild_id, vote_key, spawn_time, state, updated_by)
       VALUES (7, '침공|요툰하임|파르바|1000', 1000, 'INACTIVE', 1)`,
    ).run();

    apply034();

    expect(db.prepare('SELECT slot, name FROM invasion_servers WHERE guild_id = 7').all()).toEqual([
      { slot: 1, name: '침공1' },
    ]);
    expect(
      db
        .prepare(
          'SELECT id, boss_definition_id, invasion_server, spawn_time FROM boss_schedules ORDER BY id',
        )
        .all(),
    ).toEqual([
      {
        id: invasionScheduleId,
        boss_definition_id: invasionId,
        invasion_server: 1,
        spawn_time: 1_000,
      },
      expect.objectContaining({
        boss_definition_id: mainId,
        invasion_server: 0,
        spawn_time: 2_000,
      }),
    ]);
    expect(
      db
        .prepare(
          'SELECT type, invasion_server, spawn_time FROM schedule_history ORDER BY spawn_time',
        )
        .all(),
    ).toEqual([
      { type: '침공', invasion_server: 1, spawn_time: 1_000 },
      { type: '본섭', invasion_server: 0, spawn_time: 2_000 },
    ]);
    expect(db.prepare('SELECT vote_key FROM participation_states').pluck().all()).toEqual([
      '침공|요툰하임|파르바|1000',
    ]);

    // The recreated trigger archives new schedules with their invasion server.
    db.prepare('INSERT INTO invasion_servers (guild_id, slot, name) VALUES (7, 2, ?)').run('빵글');
    db.prepare(
      `INSERT INTO boss_schedules (guild_id, boss_definition_id, invasion_server, spawn_time, created_by)
       VALUES (7, ?, 2, 1000, 1)`,
    ).run(invasionId);
    expect(
      db
        .prepare(
          `SELECT invasion_server FROM schedule_history
           WHERE type = '침공' AND spawn_time = 1000 ORDER BY invasion_server`,
        )
        .pluck()
        .all(),
    ).toEqual([1, 2]);
    db.prepare('INSERT INTO guilds (id, name) VALUES (?, ?)').run(8, '신규 길드');
    expect(db.prepare('SELECT slot, name FROM invasion_servers WHERE guild_id = 8').all()).toEqual([
      { slot: 1, name: '침공1' },
    ]);
    expect(db.pragma('foreign_key_check')).toEqual([]);
  });
});
