-- Guild-managed invasion servers (slots 1..5). Slot 1 always exists and keeps
-- every pre-existing invasion schedule, history row and vote key.
CREATE TABLE invasion_servers (
    guild_id INTEGER NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
    slot INTEGER NOT NULL CHECK (slot BETWEEN 1 AND 5),
    name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 20),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (guild_id, slot),
    UNIQUE (guild_id, name)
);

INSERT INTO invasion_servers (guild_id, slot, name)
SELECT id, 1, '침공1' FROM guilds;

CREATE TRIGGER create_default_invasion_server_after_guild_insert
AFTER INSERT ON guilds
BEGIN
    INSERT OR IGNORE INTO invasion_servers (guild_id, slot, name) VALUES (NEW.id, 1, '침공1');
END;

CREATE TABLE invasion_server_audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id INTEGER NOT NULL,
    actor_user_id INTEGER NOT NULL,
    slot INTEGER NOT NULL,
    action TEXT NOT NULL CHECK (
        action IN ('INVASION_SERVER_CREATED', 'INVASION_SERVER_RENAMED', 'INVASION_SERVER_DELETED')
    ),
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_invasion_server_audit_logs_guild_created
    ON invasion_server_audit_logs (guild_id, created_at DESC, id DESC);

-- invasion_server: 0 for non-invasion bosses, 1..5 for invasion bosses.
DROP TRIGGER archive_boss_schedule_after_insert;

CREATE TABLE boss_schedules_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id INTEGER NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
    boss_definition_id INTEGER NOT NULL REFERENCES boss_definitions(id) ON DELETE CASCADE,
    invasion_server INTEGER NOT NULL DEFAULT 0 CHECK (invasion_server BETWEEN 0 AND 5),
    spawn_time INTEGER NOT NULL CHECK (spawn_time >= 0),
    is_mung INTEGER NOT NULL DEFAULT 0 CHECK (is_mung IN (0, 1)),
    created_by INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (guild_id, boss_definition_id, invasion_server)
);

INSERT INTO boss_schedules_new (
    id, guild_id, boss_definition_id, invasion_server, spawn_time, is_mung,
    created_by, created_at, updated_at
)
SELECT
    bs.id, bs.guild_id, bs.boss_definition_id,
    CASE WHEN bd.type = '침공' THEN 1 ELSE 0 END,
    bs.spawn_time, bs.is_mung, bs.created_by, bs.created_at, bs.updated_at
FROM boss_schedules AS bs
JOIN boss_definitions AS bd ON bd.id = bs.boss_definition_id;

DROP TABLE boss_schedules;
ALTER TABLE boss_schedules_new RENAME TO boss_schedules;

CREATE INDEX idx_boss_schedules_guild_spawn
    ON boss_schedules (guild_id, spawn_time, id);

CREATE TABLE schedule_history_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id INTEGER NOT NULL,
    boss_definition_id INTEGER,
    type TEXT NOT NULL,
    region TEXT NOT NULL,
    boss TEXT NOT NULL,
    invasion_server INTEGER NOT NULL DEFAULT 0 CHECK (invasion_server BETWEEN 0 AND 5),
    spawn_time INTEGER NOT NULL,
    is_mung INTEGER NOT NULL CHECK (is_mung IN (0, 1)),
    created_by INTEGER NOT NULL,
    recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    vote_hidden INTEGER NOT NULL DEFAULT 0 CHECK (vote_hidden IN (0, 1)),
    UNIQUE (guild_id, type, region, boss, invasion_server, spawn_time)
);

INSERT INTO schedule_history_new (
    id, guild_id, boss_definition_id, type, region, boss, invasion_server,
    spawn_time, is_mung, created_by, recorded_at, vote_hidden
)
SELECT
    id, guild_id, boss_definition_id, type, region, boss,
    CASE WHEN type = '침공' THEN 1 ELSE 0 END,
    spawn_time, is_mung, created_by, recorded_at, vote_hidden
FROM schedule_history;

DROP TABLE schedule_history;
ALTER TABLE schedule_history_new RENAME TO schedule_history;

CREATE INDEX idx_schedule_history_guild_spawn
    ON schedule_history (guild_id, spawn_time DESC);

CREATE TRIGGER archive_boss_schedule_after_insert
AFTER INSERT ON boss_schedules
BEGIN
    INSERT OR IGNORE INTO schedule_history (
        guild_id,
        boss_definition_id,
        type,
        region,
        boss,
        invasion_server,
        spawn_time,
        is_mung,
        created_by
    )
    SELECT
        NEW.guild_id,
        NEW.boss_definition_id,
        bd.type,
        bd.region,
        bd.boss,
        NEW.invasion_server,
        NEW.spawn_time,
        NEW.is_mung,
        NEW.created_by
    FROM boss_definitions AS bd
    WHERE bd.id = NEW.boss_definition_id AND bd.guild_id = NEW.guild_id;
END;

CREATE TABLE push_delivery_history_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id INTEGER NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
    boss_definition_id INTEGER NOT NULL,
    invasion_server INTEGER NOT NULL DEFAULT 0 CHECK (invasion_server BETWEEN 0 AND 5),
    schedule_id INTEGER,
    spawn_time INTEGER NOT NULL,
    lead_seconds INTEGER NOT NULL CHECK (lead_seconds IN (300, 60, 0)),
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    device_token_id INTEGER NOT NULL,
    device_key TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('PROCESSING', 'SENT', 'FAILED')),
    attempt_count INTEGER NOT NULL DEFAULT 1,
    claim_expires_at INTEGER,
    next_retry_at INTEGER,
    sent_at INTEGER,
    last_error_code TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (guild_id, boss_definition_id, invasion_server, spawn_time, lead_seconds, device_key)
);

INSERT INTO push_delivery_history_new (
    id, guild_id, boss_definition_id, invasion_server, schedule_id, spawn_time, lead_seconds,
    user_id, device_token_id, device_key, status, attempt_count, claim_expires_at,
    next_retry_at, sent_at, last_error_code, created_at, updated_at
)
SELECT
    pdh.id, pdh.guild_id, pdh.boss_definition_id,
    CASE WHEN bd.type = '침공' THEN 1 ELSE 0 END,
    pdh.schedule_id, pdh.spawn_time, pdh.lead_seconds, pdh.user_id, pdh.device_token_id,
    pdh.device_key, pdh.status, pdh.attempt_count, pdh.claim_expires_at, pdh.next_retry_at,
    pdh.sent_at, pdh.last_error_code, pdh.created_at, pdh.updated_at
FROM push_delivery_history AS pdh
LEFT JOIN boss_definitions AS bd ON bd.id = pdh.boss_definition_id;

DROP TABLE push_delivery_history;
ALTER TABLE push_delivery_history_new RENAME TO push_delivery_history;

CREATE INDEX idx_push_delivery_history_retry
    ON push_delivery_history (status, next_retry_at, claim_expires_at);

CREATE INDEX idx_push_delivery_history_guild_spawn
    ON push_delivery_history (guild_id, spawn_time, lead_seconds);
