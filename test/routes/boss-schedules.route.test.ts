import { afterEach, describe, expect, it } from 'vitest';

import { buildApp } from '../../src/app';
import { createTestConfig } from '../helpers/test-config';

const openApps: Array<Awaited<ReturnType<typeof buildApp>>> = [];
const scheduleInput = {
  type: '본섭',
  region: '요툰하임',
  boss: '파르바',
  spawnTime: 1_786_406_400_000,
};

const profileFor = (username: string, nickname: string) => ({
  username,
  password: 'strong-password',
  nickname,
  occupation: '프리스트',
  main_class: '세인트',
  combat_power: 120000,
  equipment: {},
  skills: { active: {}, passive: {} },
});

const createApp = async () => {
  const app = await buildApp(createTestConfig(), { logger: false });
  openApps.push(app);
  return app;
};

const login = async (app: Awaited<ReturnType<typeof buildApp>>, username: string) => {
  const response = await app.inject({
    method: 'POST',
    url: '/api/login',
    payload: { username, password: 'strong-password' },
  });
  return (response.json() as { token: string }).token;
};

const createGuild = async (
  app: Awaited<ReturnType<typeof buildApp>>,
  guildName: string,
  username: string,
) => {
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: {
      mode: 'CREATE_GUILD',
      guild_name: guildName,
      ...profileFor(username, `${username} 길드장`),
    },
  });
  const data = (response.json() as { data: { userId: number; guildId: number } }).data;
  return { ...data, token: await login(app, username) };
};

const joinGuild = async (
  app: Awaited<ReturnType<typeof buildApp>>,
  guildId: number,
  role: 'MEMBER' | 'ADMIN',
  username: string,
) => {
  const code = `${role}-${username}`.toUpperCase();
  app.db
    .prepare(
      `
        INSERT INTO invites (guild_id, code, role)
        VALUES (?, ?, ?)
        ON CONFLICT(guild_id, role) DO UPDATE SET code = excluded.code
      `,
    )
    .run(guildId, code, role);
  const response = await app.inject({
    method: 'POST',
    url: '/api/users/register',
    payload: { mode: 'JOIN_GUILD', code, ...profileFor(username, username) },
  });
  expect(response.statusCode).toBe(201);
  const data = response.json() as { userId: number };
  return { ...data, token: await login(app, username) };
};

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

const saveSchedule = (
  app: Awaited<ReturnType<typeof buildApp>>,
  token: string,
  input = scheduleInput,
) =>
  app.inject({
    method: 'POST',
    url: '/api/schedules',
    headers: auth(token),
    payload: [input],
  });

afterEach(async () => {
  await Promise.all(openApps.splice(0).map((app) => app.close()));
});

describe('boss definition and schedule routes', () => {
  it('serves the same server catalog to every guild in server order', async () => {
    const app = await createApp();
    const owner = await createGuild(app, '보스 정의 길드', 'bossowner');
    const member = await joinGuild(app, owner.guildId, 'MEMBER', 'bossmember');
    const otherOwner = await createGuild(app, '다른 보스 길드', 'otherbossowner');

    const listFor = async (token: string) => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/custom-bosses',
        headers: auth(token),
      });
      expect(response.statusCode).toBe(200);
      return response.json() as Array<{
        id: number;
        type: string;
        region: string;
        boss: string;
        cooldown: number;
        sort_order: number;
      }>;
    };
    const memberRows = await listFor(member.token);
    expect(memberRows.length).toBeGreaterThan(80);
    expect(memberRows).toContainEqual(expect.objectContaining({ boss: '파르바', cooldown: 12 }));
    expect(memberRows.map((row) => row.sort_order)).toEqual(memberRows.map((_, index) => index));

    const withoutIds = (rows: typeof memberRows) => rows.map((row) => ({ ...row, id: undefined }));
    expect(withoutIds(await listFor(otherOwner.token))).toEqual(withoutIds(memberRows));

    const v1 = await app.inject({
      method: 'GET',
      url: '/api/v1/bosses',
      headers: auth(owner.token),
    });
    expect(v1.statusCode).toBe(200);
    expect((v1.json() as { data: unknown[] }).data).toHaveLength(memberRows.length);
  }, 15_000);

  it('rejects every boss mutation route with BOSS_CATALOG_MANAGED for any role', async () => {
    const app = await createApp();
    const owner = await createGuild(app, '보스 쓰기 차단 길드', 'catalogowner');
    const member = await joinGuild(app, owner.guildId, 'MEMBER', 'catalogmember');
    const bossId = (
      (
        await app.inject({ method: 'GET', url: '/api/v1/bosses', headers: auth(owner.token) })
      ).json() as { data: Array<{ id: number }> }
    ).data[0]!.id;
    const countBefore = app.db
      .prepare('SELECT COUNT(*) AS count FROM boss_definitions WHERE guild_id = ?')
      .get(owner.guildId);

    const v1Routes = [
      { method: 'POST', url: '/api/v1/bosses', payload: { type: '본섭', boss: '새 보스' } },
      { method: 'DELETE', url: `/api/v1/bosses/${bossId}` },
      { method: 'PUT', url: '/api/v1/bosses/order', payload: { bossIds: [bossId] } },
      { method: 'POST', url: '/api/v1/bosses/reset' },
    ] as const;
    const legacyRoutes = [
      { method: 'POST', url: '/api/custom-bosses', payload: { type: '본섭', boss: '새 보스' } },
      { method: 'DELETE', url: `/api/custom-bosses/${bossId}` },
      {
        method: 'POST',
        url: '/api/custom-bosses/reorder',
        payload: { orderList: [{ boss: '파르바', sort_order: 3 }] },
      },
      { method: 'POST', url: '/api/admin/reset-bosses' },
    ] as const;

    for (const token of [owner.token, member.token]) {
      for (const route of v1Routes) {
        const response = await app.inject({ ...route, headers: auth(token) });
        expect(response.statusCode, `${route.method} ${route.url}`).toBe(409);
        expect(response.json()).toEqual({
          error: {
            code: 'BOSS_CATALOG_MANAGED',
            message: '보스 목록은 서버에서 관리합니다.',
            details: null,
            requestId: expect.any(String),
          },
        });
      }
      for (const route of legacyRoutes) {
        const response = await app.inject({ ...route, headers: auth(token) });
        expect(response.statusCode, `${route.method} ${route.url}`).toBe(409);
        expect(response.json()).toEqual({
          error: '보스 목록은 서버에서 관리합니다.',
          code: 'BOSS_CATALOG_MANAGED',
          message: '보스 목록은 서버에서 관리합니다.',
          details: null,
          requestId: expect.any(String),
        });
      }
    }

    for (const route of [...v1Routes, ...legacyRoutes]) {
      expect((await app.inject(route)).statusCode, `${route.method} ${route.url}`).toBe(401);
    }
    expect(
      app.db
        .prepare('SELECT COUNT(*) AS count FROM boss_definitions WHERE guild_id = ?')
        .get(owner.guildId),
    ).toEqual(countBefore);
  }, 15_000);

  it('includes Vanaheim bosses once for new guilds and legacy clients', async () => {
    const app = await createApp();
    const owner = await createGuild(app, '바나하임 길드', 'vanaheimowner');
    const vanaheimKeys = (['침공', '본섭'] as const).flatMap((type) =>
      ['엘디르', '안나르엘디르', '스쿨드', '스카디', '에기르'].map((boss) => `${type}|${boss}`),
    );
    const listVanaheim = async (url: string) => {
      const response = await app.inject({ method: 'GET', url, headers: auth(owner.token) });
      expect(response.statusCode).toBe(200);
      const body = response.json() as
        | { data: Array<{ type: string; region: string; boss: string; cooldownHours: number }> }
        | Array<{ type: string; region: string; boss: string; cooldownHours?: number }>;
      const rows = Array.isArray(body) ? body : body.data;
      return rows.filter((row) => row.region === '바나하임');
    };

    const v1Rows = await listVanaheim('/api/v1/bosses');
    expect(v1Rows.map((row) => `${row.type}|${row.boss}`)).toEqual(vanaheimKeys);
    expect(v1Rows.map((row) => row.cooldownHours)).toEqual([
      60, 60, 60, 60, 120, 60, 60, 60, 60, 120,
    ]);
    expect(
      (await listVanaheim('/api/custom-bosses')).map((row) => `${row.type}|${row.boss}`),
    ).toEqual(vanaheimKeys);
  });

  it('returns Freya in both Niflheim lists and the Monday guild war in both contracts', async () => {
    const app = await createApp();
    const owner = await createGuild(app, '프레이 검증 길드', 'freyacatalogowner');
    const v1 = await app.inject({
      method: 'GET',
      url: '/api/v1/bosses',
      headers: auth(owner.token),
    });
    const legacy = await app.inject({
      method: 'GET',
      url: '/api/custom-bosses',
      headers: auth(owner.token),
    });
    expect(v1.statusCode).toBe(200);
    expect(legacy.statusCode).toBe(200);
    const definitions = v1.json<{
      data: Array<{ type: string; region: string; boss: string; cooldownHours: number }>;
    }>().data;
    for (const type of ['침공', '본섭']) {
      const niflheim = definitions.filter((row) => row.type === type && row.region === '니플하임');
      expect(niflheim.map(({ boss }) => boss)).toEqual([
        '히로킨',
        '호드',
        '헤이드',
        '프레이',
        '이미르',
      ]);
      expect(niflheim.find(({ boss }) => boss === '프레이')?.cooldownHours).toBe(60);
    }
    expect(definitions.filter(({ boss }) => boss === '길드 쟁탈전')).toEqual([
      expect.objectContaining({
        type: '고정',
        region: '공통',
        cooldownHours: 0,
        timeText: '21:30:00',
        days: ['월'],
      }),
    ]);
    expect(legacy.json()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: '고정',
          region: '공통',
          boss: '길드 쟁탈전',
          cooldown: 0,
          timeStr: '21:30:00',
          days: '월',
        }),
      ]),
    );
  });

  it('saves schedules idempotently, returns both contracts, and keeps immutable occurrence history', async () => {
    const app = await createApp();
    const owner = await createGuild(app, '일정 저장 길드', 'scheduleowner');
    const member = await joinGuild(app, owner.guildId, 'MEMBER', 'schedulemember');

    const memberSaved = await saveSchedule(app, member.token);
    expect(memberSaved.statusCode).toBe(200);
    expect((await saveSchedule(app, owner.token)).statusCode).toBe(200);
    expect((await saveSchedule(app, owner.token)).statusCode).toBe(200);

    const legacy = await app.inject({
      method: 'GET',
      url: '/api/schedules',
      headers: auth(member.token),
    });
    expect(legacy.json()).toEqual([
      expect.objectContaining({
        ...scheduleInput,
        id: expect.any(Number),
        is_mung: 0,
        isFixed: false,
      }),
    ]);

    const v1 = await app.inject({
      method: 'GET',
      url: '/api/v1/schedules',
      headers: auth(owner.token),
    });
    expect(v1.json()).toEqual({
      data: [
        expect.objectContaining({
          ...scheduleInput,
          bossDefinitionId: expect.any(Number),
          isMung: false,
        }),
      ],
    });

    const historyCount = app.db
      .prepare('SELECT COUNT(*) AS count FROM schedule_history WHERE guild_id = ?')
      .get(owner.guildId) as { count: number };
    expect(historyCount.count).toBe(1);
  });

  it('uses boss definition IDs for v1 schedules and participation targets', async () => {
    const app = await createApp();
    const owner = await createGuild(app, 'ID 참여 설정 길드', 'targetidowner');
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/bosses',
          headers: auth(owner.token),
        })
      ).statusCode,
    ).toBe(200);
    const definition = app.db
      .prepare(
        'SELECT id FROM boss_definitions WHERE guild_id = ? AND type = ? AND region = ? AND boss = ?',
      )
      .get(owner.guildId, scheduleInput.type, scheduleInput.region, scheduleInput.boss) as {
      id: number;
    };

    const saved = await app.inject({
      method: 'POST',
      url: '/api/v1/schedules',
      headers: auth(owner.token),
      payload: { schedules: [{ ...scheduleInput, bossDefinitionId: definition.id }] },
    });
    expect(saved.statusCode).toBe(201);

    const updated = await app.inject({
      method: 'PUT',
      url: '/api/v1/participation-targets',
      headers: auth(owner.token),
      payload: { bossDefinitionIds: [definition.id] },
    });
    expect(updated.statusCode).toBe(204);

    // The catalog has the same boss under the invasion type; targets stay independent.
    const invasionDefinitionId = (
      app.db
        .prepare(
          'SELECT id FROM boss_definitions WHERE guild_id = ? AND type = ? AND region = ? AND boss = ?',
        )
        .get(owner.guildId, '침공', scheduleInput.region, scheduleInput.boss) as { id: number }
    ).id;

    const independentlyUpdated = await app.inject({
      method: 'PUT',
      url: '/api/v1/participation-targets',
      headers: auth(owner.token),
      payload: { bossDefinitionIds: [definition.id, invasionDefinitionId] },
    });
    expect(independentlyUpdated.statusCode).toBe(204);

    const targets = await app.inject({
      method: 'GET',
      url: '/api/v1/participation-targets',
      headers: auth(owner.token),
    });
    const targetIds = (targets.json() as { data: { bossDefinitionIds: number[] } }).data
      .bossDefinitionIds;
    expect([...targetIds].sort((a, b) => a - b)).toEqual(
      [definition.id, invasionDefinitionId].sort((a, b) => a - b),
    );

    const states = await app.inject({
      method: 'GET',
      url: '/api/v1/participation-states',
      headers: auth(owner.token),
    });
    expect(states.statusCode).toBe(200);
    expect(states.json()).toEqual({ data: [] });
  });

  it('calculates cut from server time and mung from the verified current occurrence', async () => {
    const app = await createApp();
    const owner = await createGuild(app, '컷 멍 길드', 'actionowner');
    const member = await joinGuild(app, owner.guildId, 'MEMBER', 'actionmember');
    expect((await saveSchedule(app, member.token)).statusCode).toBe(200);

    const mung = await app.inject({
      method: 'POST',
      url: '/api/schedules/mung',
      headers: auth(member.token),
      payload: {
        type: scheduleInput.type,
        region: scheduleInput.region,
        boss: scheduleInput.boss,
        currentSpawnTime: scheduleInput.spawnTime,
      },
    });
    expect(mung.statusCode).toBe(200);
    expect(mung.json()).toEqual({
      success: true,
      nextSpawn: scheduleInput.spawnTime + 12 * 3_600_000,
    });

    const staleMung = await app.inject({
      method: 'POST',
      url: '/api/schedules/mung',
      headers: auth(member.token),
      payload: {
        type: scheduleInput.type,
        region: scheduleInput.region,
        boss: scheduleInput.boss,
        currentSpawnTime: scheduleInput.spawnTime,
      },
    });
    expect(staleMung.statusCode).toBe(409);
    expect(staleMung.json()).toMatchObject({ code: 'SCHEDULE_CURRENT_SPAWN_MISMATCH' });

    const beforeCut = Date.now();
    const cut = await app.inject({
      method: 'POST',
      url: '/api/v1/schedules/cut',
      headers: auth(member.token),
      payload: {
        type: scheduleInput.type,
        region: scheduleInput.region,
        boss: scheduleInput.boss,
      },
    });
    const nextSpawnTime = (cut.json() as { data: { nextSpawnTime: number } }).data.nextSpawnTime;
    expect(nextSpawnTime).toBeGreaterThanOrEqual(beforeCut + 12 * 3_600_000);
    expect(nextSpawnTime).toBeLessThanOrEqual(Date.now() + 12 * 3_600_000);

    const schedules = await app.inject({
      method: 'GET',
      url: '/api/schedules',
      headers: auth(member.token),
    });
    const scheduleId = (schedules.json() as Array<{ id: number }>)[0]?.id;
    const deleted = await app.inject({
      method: 'DELETE',
      url: `/api/schedules/${scheduleId}`,
      headers: auth(member.token),
    });
    expect(deleted.statusCode).toBe(200);

    expect((await saveSchedule(app, member.token)).statusCode).toBe(200);
    const deniedReset = await app.inject({
      method: 'DELETE',
      url: '/api/schedules-all',
      headers: auth(member.token),
    });
    expect(deniedReset.statusCode).toBe(403);
  });

  it('manages participation targets and toggles occurrence participation without cross-guild leaks', async () => {
    const app = await createApp();
    const owner = await createGuild(app, '참여 일정 길드', 'participantowner');
    const member = await joinGuild(app, owner.guildId, 'MEMBER', 'participantmember');
    const otherOwner = await createGuild(app, '외부 참여 길드', 'otherparticipant');
    expect((await saveSchedule(app, owner.token)).statusCode).toBe(200);

    const deniedTargets = await app.inject({
      method: 'POST',
      url: '/api/participation-targets',
      headers: auth(member.token),
      payload: { bosses: ['파르바'] },
    });
    expect(deniedTargets.statusCode).toBe(403);

    const targets = await app.inject({
      method: 'POST',
      url: '/api/participation-targets',
      headers: auth(owner.token),
      payload: { bosses: ['파르바'] },
    });
    expect(targets.statusCode).toBe(200);

    const toggleUrl = `/api/participants/${encodeURIComponent(scheduleInput.boss)}`;
    const joined = await app.inject({
      method: 'POST',
      url: toggleUrl,
      headers: auth(member.token),
      payload: {
        type: scheduleInput.type,
        region: scheduleInput.region,
        spawnTime: scheduleInput.spawnTime,
      },
    });
    expect(joined.json()).toEqual({ joined: true });

    const participants = await app.inject({
      method: 'GET',
      url: '/api/participants',
      headers: auth(owner.token),
    });
    const voteKey = `${scheduleInput.type}|${scheduleInput.region}|${scheduleInput.boss}|${scheduleInput.spawnTime}`;
    expect(participants.json()).toEqual({ [voteKey]: ['participantmember'] });

    const isolated = await app.inject({
      method: 'GET',
      url: '/api/participants',
      headers: auth(otherOwner.token),
    });
    expect(isolated.json()).toEqual({});

    app.db
      .prepare(
        `
          INSERT INTO participation_states (guild_id, vote_key, spawn_time, state, updated_by)
          VALUES (?, ?, ?, 'INACTIVE', ?)
        `,
      )
      .run(owner.guildId, voteKey, scheduleInput.spawnTime, owner.userId);
    const closed = await app.inject({
      method: 'POST',
      url: toggleUrl,
      headers: auth(member.token),
      payload: {
        type: scheduleInput.type,
        region: scheduleInput.region,
        spawnTime: scheduleInput.spawnTime,
      },
    });
    expect(closed.statusCode).toBe(409);
    expect(closed.json()).toMatchObject({ code: 'PARTICIPATION_CLOSED' });
  }, 15_000);

  it('deletes and resets only the current guild schedules while preserving history and audits', async () => {
    const app = await createApp();
    const owner = await createGuild(app, '일정 초기화 길드', 'resetowner');
    const otherOwner = await createGuild(app, '일정 유지 길드', 'keepowner');
    expect((await saveSchedule(app, owner.token)).statusCode).toBe(200);
    expect((await saveSchedule(app, otherOwner.token)).statusCode).toBe(200);

    const reset = await app.inject({
      method: 'DELETE',
      url: '/api/schedules-all',
      headers: auth(owner.token),
    });
    expect(reset.statusCode).toBe(200);

    const own = await app.inject({
      method: 'GET',
      url: '/api/schedules',
      headers: auth(owner.token),
    });
    const other = await app.inject({
      method: 'GET',
      url: '/api/schedules',
      headers: auth(otherOwner.token),
    });
    expect(own.json()).toEqual([]);
    expect(other.json()).toHaveLength(1);

    const history = app.db
      .prepare('SELECT COUNT(*) AS count FROM schedule_history WHERE guild_id = ?')
      .get(owner.guildId) as { count: number };
    const audit = app.db
      .prepare(
        "SELECT metadata_json FROM schedule_audit_logs WHERE guild_id = ? AND action = 'SCHEDULES_RESET'",
      )
      .get(owner.guildId) as { metadata_json: string };
    expect(history.count).toBe(1);
    expect(JSON.parse(audit.metadata_json)).toEqual({ removedCount: 1 });
  });
});
