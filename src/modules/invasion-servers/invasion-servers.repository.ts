import type Database from 'better-sqlite3';

import { withTransaction } from '../../infrastructure/db/transaction';
import type { UserRole } from '../auth/auth.types';
import {
  DEFAULT_INVASION_SERVER_SLOT,
  defaultInvasionServerName,
  type InvasionServer,
  type InvasionServerActor,
  type InvasionServerAuditAction,
} from './invasion-servers.types';

interface ActorRow {
  id: number;
  guild_id: number;
  role: UserRole;
  is_active: number;
}

export class InvasionServersRepository {
  public constructor(private readonly db: Database.Database) {}

  public findActor(userId: number, guildId: number): InvasionServerActor | null {
    const row = this.db
      .prepare('SELECT id, guild_id, role, is_active FROM users WHERE id = ? AND guild_id = ?')
      .get(userId, guildId) as ActorRow | undefined;
    if (!row) return null;
    return { id: row.id, guildId: row.guild_id, role: row.role, isActive: row.is_active === 1 };
  }

  /** Safety net: the guild insert trigger normally creates the default server. */
  public ensureDefault(guildId: number): void {
    this.db
      .prepare('INSERT OR IGNORE INTO invasion_servers (guild_id, slot, name) VALUES (?, ?, ?)')
      .run(
        guildId,
        DEFAULT_INVASION_SERVER_SLOT,
        defaultInvasionServerName(DEFAULT_INVASION_SERVER_SLOT),
      );
  }

  public findAll(guildId: number): InvasionServer[] {
    return this.db
      .prepare('SELECT slot, name FROM invasion_servers WHERE guild_id = ? ORDER BY slot ASC')
      .all(guildId) as InvasionServer[];
  }

  public create(actor: InvasionServerActor, slot: number, name: string): void {
    withTransaction(this.db, () => {
      this.db
        .prepare('INSERT INTO invasion_servers (guild_id, slot, name) VALUES (?, ?, ?)')
        .run(actor.guildId, slot, name);
      this.insertAudit(actor, slot, 'INVASION_SERVER_CREATED', { name });
    });
  }

  public rename(actor: InvasionServerActor, server: InvasionServer, name: string): void {
    withTransaction(this.db, () => {
      this.db
        .prepare(
          `
            UPDATE invasion_servers SET name = ?, updated_at = CURRENT_TIMESTAMP
            WHERE guild_id = ? AND slot = ?
          `,
        )
        .run(name, actor.guildId, server.slot);
      this.insertAudit(actor, server.slot, 'INVASION_SERVER_RENAMED', {
        previousName: server.name,
        name,
      });
    });
  }

  /** Removes the server and its current schedules; schedule history and votes are kept. */
  public delete(actor: InvasionServerActor, server: InvasionServer): number {
    return withTransaction(this.db, () => {
      const removedSchedules = this.db
        .prepare('DELETE FROM boss_schedules WHERE guild_id = ? AND invasion_server = ?')
        .run(actor.guildId, server.slot).changes;
      this.db
        .prepare('DELETE FROM invasion_servers WHERE guild_id = ? AND slot = ?')
        .run(actor.guildId, server.slot);
      this.insertAudit(actor, server.slot, 'INVASION_SERVER_DELETED', {
        name: server.name,
        removedScheduleCount: removedSchedules,
      });
      return removedSchedules;
    });
  }

  private insertAudit(
    actor: InvasionServerActor,
    slot: number,
    action: InvasionServerAuditAction,
    metadata: Record<string, unknown>,
  ): void {
    this.db
      .prepare(
        `
          INSERT INTO invasion_server_audit_logs (
            guild_id, actor_user_id, slot, action, metadata_json
          )
          VALUES (?, ?, ?, ?, ?)
        `,
      )
      .run(actor.guildId, actor.id, slot, action, JSON.stringify(metadata));
  }
}
