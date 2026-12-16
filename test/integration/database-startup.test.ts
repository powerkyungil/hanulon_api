import { once } from 'node:events';
import { copyFileSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import Database from 'better-sqlite3';
import { expect, it } from 'vitest';

import { runMigrations } from '../../src/infrastructure/db/migration-runner';
import {
  BOSS_CATALOG_VERSION,
  DEFAULT_BOSS_DEFINITIONS,
} from '../../src/modules/bosses/bosses.constants';

const migrations = join(process.cwd(), 'src/infrastructure/db/migrations');

const startWorker = (role: 'api' | 'fcm', databasePath: string, start: SharedArrayBuffer) =>
  new Worker(
    `
      require('tsx/cjs');
      const { parentPort, workerData } = require('node:worker_threads');
      const { createTestConfig } = require('./test/helpers/test-config.ts');
      const { buildApp } = require('./src/app.ts');
      const { openDatabase } = require('./src/infrastructure/db/client.ts');

      (async () => {
        const { role, databasePath, start } = workerData;
        const config = { ...createTestConfig(), databasePath };
        const gate = new Int32Array(start);
        parentPort.postMessage('ready');
        Atomics.wait(gate, 0, 0);
        if (role === 'api') {
          const app = await buildApp(config, { logger: false });
          await app.ready();
          await app.close();
        } else {
          openDatabase(config).db.close();
        }
      })().catch((error) => { throw error; });
    `,
    { eval: true, workerData: { role, databasePath, start } },
  );

const copyMigrationsBefore031 = (directory: string) => {
  for (const file of readdirSync(migrations).filter((name) => name < '031_')) {
    copyFileSync(join(migrations, file), join(directory, file));
  }
};

it.each([
  { mode: 'existing', guildId: 50, migrationAdds: 10 },
  { mode: 'fresh', guildId: 1, migrationAdds: 0 },
])(
  'lets the API and FCM start concurrently with a $mode database',
  async ({ mode, guildId, migrationAdds }) => {
    const directory = mkdtempSync(join(tmpdir(), 'odin-database-startup-'));
    const databasePath = join(directory, 'fixture.sqlite');
    const db = new Database(databasePath);
    const workers: Worker[] = [];
    try {
      if (mode === 'existing') {
        db.pragma('foreign_keys = ON');
        db.pragma('journal_mode = WAL');
        copyMigrationsBefore031(directory);
        runMigrations(db, directory);
        db.prepare('INSERT INTO guilds (id, name) VALUES (?, ?)').run(guildId, '경합 테스트');
        db.prepare('INSERT INTO boss_definition_seed_state (guild_id) VALUES (?)').run(guildId);
      }

      const gate = new SharedArrayBuffer(4);
      const start = new Int32Array(gate);
      workers.push(startWorker('api', databasePath, gate));
      workers.push(startWorker('fcm', databasePath, gate));
      const exits = Promise.all(workers.map((worker) => once(worker, 'exit')));
      await Promise.all(workers.map((worker) => once(worker, 'message')));
      Atomics.store(start, 0, 1);
      Atomics.notify(start, 0);
      expect(await exits).toEqual([[0], [0]]);

      expect(
        db
          .prepare(
            `SELECT version FROM schema_migrations
        WHERE version >= '031' ORDER BY version`,
          )
          .pluck()
          .all(),
      ).toEqual([
        '031_vanaheim_default_bosses',
        '032_boss_catalog_sync_state',
        '033_guild_dungeon_schedules',
        '034_invasion_servers',
      ]);
      expect(
        db.prepare('SELECT COUNT(*) FROM boss_definitions WHERE guild_id = ?').pluck().get(guildId),
      ).toBe(DEFAULT_BOSS_DEFINITIONS.length);
      expect(
        db
          .prepare("SELECT COUNT(*) FROM invites WHERE guild_id = ? AND role = 'MEMBER'")
          .pluck()
          .get(guildId),
      ).toBe(1);
      expect(
        db
          .prepare(
            'SELECT catalog_version, added_count FROM boss_catalog_sync_state WHERE guild_id = ?',
          )
          .get(guildId),
      ).toEqual({
        catalog_version: BOSS_CATALOG_VERSION,
        added_count: DEFAULT_BOSS_DEFINITIONS.length - migrationAdds,
      });
    } finally {
      await Promise.all(workers.map((worker) => worker.terminate()));
      db.close();
      rmSync(directory, { recursive: true });
    }
  },
  15_000,
);

it('rolls back all pending migration files if a later migration fails', () => {
  const directory = mkdtempSync(join(tmpdir(), 'odin-migration-rollback-'));
  const db = new Database(':memory:');
  try {
    db.pragma('foreign_keys = ON');
    copyMigrationsBefore031(directory);
    runMigrations(db, directory);
    db.exec('INSERT INTO boss_definition_seed_state (guild_id) VALUES (1)');
    copyFileSync(
      join(migrations, '031_vanaheim_default_bosses.sql'),
      join(directory, '031_vanaheim_default_bosses.sql'),
    );
    const lastMigration = join(directory, '032_boss_catalog_sync_state.sql');
    writeFileSync(lastMigration, 'SELECT * FROM missing_fixture_table;');

    expect(() => runMigrations(db, directory)).toThrow('no such table');
    expect(
      db.prepare("SELECT version FROM schema_migrations WHERE version >= '031'").all(),
    ).toEqual([]);
    expect(db.prepare("SELECT id FROM boss_definitions WHERE region = '바나하임'").all()).toEqual(
      [],
    );

    copyFileSync(join(migrations, '032_boss_catalog_sync_state.sql'), lastMigration);
    expect(runMigrations(db, directory)).toBe(readdirSync(directory).length);
    expect(
      db.prepare("SELECT COUNT(*) FROM boss_definitions WHERE region = '바나하임'").pluck().get(),
    ).toBe(10);
  } finally {
    db.close();
    rmSync(directory, { recursive: true });
  }
});
