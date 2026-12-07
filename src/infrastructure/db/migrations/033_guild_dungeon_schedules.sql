CREATE TABLE guild_dungeon_schedule_revisions (
    boss_definition_id INTEGER NOT NULL REFERENCES boss_definitions(id) ON DELETE CASCADE,
    effective_at INTEGER NOT NULL CHECK (effective_at >= 0),
    day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 1 AND 7),
    time_text TEXT NOT NULL CHECK (
        time_text GLOB '[0-2][0-9]:[0-5][0-9]:[0-5][0-9]' AND substr(time_text, 1, 2) <= '23'
    ),
    updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    PRIMARY KEY (boss_definition_id, effective_at)
);

-- The boss definition only allocates an ID shared by the schedule, votes and push payloads.
-- Its recurring rule and previous versions live in guild_dungeon_schedule_revisions.
CREATE VIEW boss_definition_periods AS
SELECT d.id, d.guild_id, d.type, d.region, d.boss, d.cooldown_hours, d.time_text,
       d.days, d.color, d.sort_order, NULL AS effective_at, NULL AS effective_until
FROM boss_definitions AS d
WHERE NOT EXISTS (
    SELECT 1 FROM guild_dungeon_schedule_revisions AS r WHERE r.boss_definition_id = d.id
)
UNION ALL
SELECT d.id, d.guild_id, d.type, d.region, d.boss, d.cooldown_hours, r.time_text,
       substr('월화수목금토일', r.day_of_week, 1), d.color, d.sort_order, r.effective_at,
       (
           SELECT MIN(next.effective_at)
           FROM guild_dungeon_schedule_revisions AS next
           WHERE next.boss_definition_id = r.boss_definition_id AND next.effective_at > r.effective_at
       )
FROM guild_dungeon_schedule_revisions AS r
JOIN boss_definitions AS d ON d.id = r.boss_definition_id;
