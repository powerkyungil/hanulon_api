import { afterEach, describe, expect, it } from 'vitest';

import { buildApp } from '../../src/app';
import { createTestConfig } from '../helpers/test-config';

type App = Awaited<ReturnType<typeof buildApp>>;

const openApps: App[] = [];
const invasionBoss = { type: '침공', region: '요툰하임', boss: '파르바' };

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

const login = async (app: App, username: string) => {
  const response = await app.inject({
    method: 'POST',
    url: '/api/login',
    payload: { username, password: 'strong-password' },
  });
  return (response.json() as { token: string }).token;
};

const createGuild = async (app: App, guildName: string, username: string) => {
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

const joinGuild = async (app: App, guildId: number, role: 'MEMBER' | 'ADMIN', username: string) => {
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

const listServers = async (app: App, token: string) => {
  const response = await app.inject({
    method: 'GET',
    url: '/api/v1/invasion-servers',
    headers: auth(token),
  });
  expect(response.statusCode).toBe(200);
  return (response.json() as { data: Array<{ slot: number; name: string }> }).data;
};

const createServer = (app: App, token: string, name: string) =>
  app.inject({
    method: 'POST',
    url: '/api/v1/invasion-servers',
    headers: auth(token),
    payload: { name },
  });

const renameServer = (app: App, token: string, slot: number, name: string) =>
  app.inject({
    method: 'PATCH',
    url: `/api/v1/invasion-servers/${slot}`,
    headers: auth(token),
    payload: { name },
  });

const saveSchedules = (app: App, token: string, schedules: Array<Record<string, unknown>>) =>
  app.inject({ method: 'POST', url: '/api/schedules', headers: auth(token), payload: schedules });

const getSchedules = async (app: App, token: string) => {
  const response = await app.inject({
    method: 'GET',
    url: '/api/v1/schedules',
    headers: auth(token),
  });
  expect(response.statusCode).toBe(200);
  return (
    response.json() as {
      data: Array<{
        id: number;
        type: string;
        boss: string;
        invasionServer: number | null;
        invasionServerName: string | null;
        spawnTime: number;
      }>;
    }
  ).data;
};

afterEach(async () => {
  await Promise.all(openApps.splice(0).map((app) => app.close()));
});

describe('invasion server routes', () => {
  it('lets managers add, rename and delete up to five servers per guild', async () => {
    const app = await createApp();
    const owner = await createGuild(app, '침공 서버 길드', 'invasionowner');
    const admin = await joinGuild(app, owner.guildId, 'ADMIN', 'invasionadmin');
    const member = await joinGuild(app, owner.guildId, 'MEMBER', 'invasionmember');
    const other = await createGuild(app, '다른 침공 길드', 'otherinvasion');

    expect(await listServers(app, member.token)).toEqual([{ slot: 1, name: '침공1' }]);

    const denied = await createServer(app, member.token, '빵글');
    expect(denied.statusCode).toBe(403);
    expect(denied.json()).toMatchObject({ error: { code: 'FORBIDDEN' } });
    expect((await renameServer(app, member.token, 1, '강글')).statusCode).toBe(403);

    const renamed = await renameServer(app, owner.token, 1, '  강글  ');
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json()).toEqual({ data: { slot: 1, name: '강글' } });

    const created = await createServer(app, admin.token, '빵글');
    expect(created.statusCode).toBe(201);
    expect(created.json()).toEqual({ data: { slot: 2, name: '빵글' } });
    expect((await createServer(app, owner.token, '성울')).json()).toEqual({
      data: { slot: 3, name: '성울' },
    });

    const duplicated = await createServer(app, owner.token, '강글');
    expect(duplicated.statusCode).toBe(409);
    expect(duplicated.json()).toMatchObject({ error: { code: 'INVASION_SERVER_NAME_DUPLICATED' } });
    expect((await renameServer(app, owner.token, 3, '빵글')).statusCode).toBe(409);
    const blank = await createServer(app, owner.token, '   ');
    expect(blank.statusCode).toBe(422);
    expect(blank.json()).toMatchObject({ error: { code: 'INVASION_SERVER_NAME_INVALID' } });
    expect((await renameServer(app, owner.token, 4, '없음')).statusCode).toBe(404);

    expect((await createServer(app, owner.token, '넷째')).statusCode).toBe(201);
    expect((await createServer(app, owner.token, '다섯째')).statusCode).toBe(201);
    const limit = await createServer(app, owner.token, '여섯째');
    expect(limit.statusCode).toBe(409);
    expect(limit.json()).toMatchObject({ error: { code: 'INVASION_SERVER_LIMIT' } });

    const defaultDelete = await app.inject({
      method: 'DELETE',
      url: '/api/v1/invasion-servers/1',
      headers: auth(owner.token),
    });
    expect(defaultDelete.statusCode).toBe(409);
    expect(defaultDelete.json()).toMatchObject({
      error: { code: 'INVASION_SERVER_DEFAULT_REQUIRED' },
    });
    const memberDelete = await app.inject({
      method: 'DELETE',
      url: '/api/v1/invasion-servers/3',
      headers: auth(member.token),
    });
    expect(memberDelete.statusCode).toBe(403);
    const deleted = await app.inject({
      method: 'DELETE',
      url: '/api/v1/invasion-servers/3',
      headers: auth(owner.token),
    });
    expect(deleted.statusCode).toBe(204);

    // The freed slot is reused by the next server.
    expect((await createServer(app, owner.token, '새서버')).json()).toEqual({
      data: { slot: 3, name: '새서버' },
    });
    expect(await listServers(app, member.token)).toEqual([
      { slot: 1, name: '강글' },
      { slot: 2, name: '빵글' },
      { slot: 3, name: '새서버' },
      { slot: 4, name: '넷째' },
      { slot: 5, name: '다섯째' },
    ]);
    expect(await listServers(app, other.token)).toEqual([{ slot: 1, name: '침공1' }]);
    expect(
      app.db
        .prepare('SELECT action FROM invasion_server_audit_logs WHERE guild_id = ? ORDER BY id')
        .pluck()
        .all(owner.guildId),
    ).toEqual([
      'INVASION_SERVER_RENAMED',
      'INVASION_SERVER_CREATED',
      'INVASION_SERVER_CREATED',
      'INVASION_SERVER_CREATED',
      'INVASION_SERVER_CREATED',
      'INVASION_SERVER_DELETED',
      'INVASION_SERVER_CREATED',
    ]);
  }, 15_000);

  it('keeps a separate current schedule per invasion server', async () => {
    const app = await createApp();
    const owner = await createGuild(app, '서버별 일정 길드', 'serverscheduleowner');
    const member = await joinGuild(app, owner.guildId, 'MEMBER', 'serverschedulemember');
    expect((await renameServer(app, owner.token, 1, '강글')).statusCode).toBe(200);
    expect((await createServer(app, owner.token, '빵글')).statusCode).toBe(201);

    const firstSpawn = Date.now() + 3_600_000;
    const secondSpawn = Date.now() + 7_200_000;
    const saved = await saveSchedules(app, member.token, [
      { ...invasionBoss, spawnTime: firstSpawn },
      { ...invasionBoss, invasionServer: 2, spawnTime: secondSpawn },
      { type: '본섭', region: '요툰하임', boss: '파르바', spawnTime: firstSpawn },
    ]);
    expect(saved.statusCode).toBe(200);

    const schedules = await getSchedules(app, member.token);
    expect(
      schedules.map(({ type, boss, invasionServer, invasionServerName, spawnTime }) => ({
        type,
        boss,
        invasionServer,
        invasionServerName,
        spawnTime,
      })),
    ).toEqual([
      {
        type: '침공',
        boss: '파르바',
        invasionServer: 1,
        invasionServerName: '강글',
        spawnTime: firstSpawn,
      },
      {
        type: '본섭',
        boss: '파르바',
        invasionServer: null,
        invasionServerName: null,
        spawnTime: firstSpawn,
      },
      {
        type: '침공',
        boss: '파르바',
        invasionServer: 2,
        invasionServerName: '빵글',
        spawnTime: secondSpawn,
      },
    ]);

    // Replacing one server's schedule leaves the other server untouched.
    const replaced = await saveSchedules(app, member.token, [
      { ...invasionBoss, invasionServer: 2, spawnTime: secondSpawn + 60_000 },
    ]);
    expect(replaced.statusCode).toBe(200);
    expect(
      (await getSchedules(app, member.token))
        .filter((schedule) => schedule.type === '침공')
        .map((schedule) => [schedule.invasionServer, schedule.spawnTime]),
    ).toEqual([
      [1, firstSpawn],
      [2, secondSpawn + 60_000],
    ]);

    const cut = await app.inject({
      method: 'POST',
      url: '/api/v1/schedules/cut',
      headers: auth(member.token),
      payload: { ...invasionBoss, invasionServer: 2 },
    });
    expect(cut.statusCode).toBe(200);
    const cutSpawn = (cut.json() as { data: { nextSpawnTime: number } }).data.nextSpawnTime;
    const mung = await app.inject({
      method: 'POST',
      url: '/api/v1/schedules/mung',
      headers: auth(member.token),
      payload: { ...invasionBoss, currentSpawnTime: firstSpawn },
    });
    expect(mung.statusCode).toBe(200);
    expect(
      (await getSchedules(app, member.token))
        .filter((schedule) => schedule.type === '침공')
        .map((schedule) => [schedule.invasionServer, schedule.spawnTime])
        .sort((a, b) => a[0]! - b[0]!),
    ).toEqual([
      [1, firstSpawn + 12 * 3_600_000],
      [2, cutSpawn],
    ]);

    const duplicated = await saveSchedules(app, member.token, [
      { ...invasionBoss, spawnTime: firstSpawn },
      { ...invasionBoss, invasionServer: 1, spawnTime: secondSpawn },
    ]);
    expect(duplicated.statusCode).toBe(409);
    expect(duplicated.json()).toMatchObject({ code: 'SCHEDULE_DUPLICATED' });

    const unknownServer = await saveSchedules(app, member.token, [
      { ...invasionBoss, invasionServer: 3, spawnTime: firstSpawn },
    ]);
    expect(unknownServer.statusCode).toBe(404);
    expect(unknownServer.json()).toMatchObject({ code: 'INVASION_SERVER_NOT_FOUND' });

    const notInvasion = await saveSchedules(app, member.token, [
      {
        type: '본섭',
        region: '요툰하임',
        boss: '파르바',
        invasionServer: 1,
        spawnTime: firstSpawn,
      },
    ]);
    expect(notInvasion.statusCode).toBe(422);
    expect(notInvasion.json()).toMatchObject({ code: 'INVASION_SERVER_NOT_ALLOWED' });

    // Deleting a server removes its current schedule but keeps server 1.
    const deleted = await app.inject({
      method: 'DELETE',
      url: '/api/v1/invasion-servers/2',
      headers: auth(owner.token),
    });
    expect(deleted.statusCode).toBe(204);
    expect(
      (await getSchedules(app, member.token))
        .filter((schedule) => schedule.type === '침공')
        .map((schedule) => schedule.invasionServer),
    ).toEqual([1]);
  }, 15_000);

  it('separates participation and votes per invasion server while keeping server 1 vote keys', async () => {
    const app = await createApp();
    const owner = await createGuild(app, '서버별 투표 길드', 'servervoteowner');
    const member = await joinGuild(app, owner.guildId, 'MEMBER', 'servervotemember');
    expect((await createServer(app, owner.token, '빵글')).statusCode).toBe(201);

    const bosses = await app.inject({
      method: 'GET',
      url: '/api/v1/bosses',
      headers: auth(owner.token),
    });
    const definitionId = (
      bosses.json() as { data: Array<{ id: number; type: string; region: string; boss: string }> }
    ).data.find(
      (definition) =>
        definition.type === invasionBoss.type &&
        definition.region === invasionBoss.region &&
        definition.boss === invasionBoss.boss,
    )!.id;
    const targets = await app.inject({
      method: 'PUT',
      url: '/api/v1/participation-targets',
      headers: auth(owner.token),
      payload: { bossDefinitionIds: [definitionId] },
    });
    expect(targets.statusCode).toBe(204);

    const spawnTime = Date.now() + 3_600_000;
    expect(
      (
        await saveSchedules(app, owner.token, [
          { ...invasionBoss, spawnTime },
          { ...invasionBoss, invasionServer: 2, spawnTime },
        ])
      ).statusCode,
    ).toBe(200);

    const toggle = (invasionServer?: number) =>
      app.inject({
        method: 'PUT',
        url: `/api/v1/participants/${encodeURIComponent(invasionBoss.boss)}`,
        headers: auth(member.token),
        payload: {
          type: invasionBoss.type,
          region: invasionBoss.region,
          ...(invasionServer === undefined ? {} : { invasionServer }),
          spawnTime,
        },
      });
    expect((await toggle(2)).json()).toEqual({ data: { joined: true } });
    expect((await toggle()).json()).toEqual({ data: { joined: true } });

    const serverOneKey = `침공|${invasionBoss.region}|${invasionBoss.boss}|${spawnTime}`;
    const serverTwoKey = `침공#2|${invasionBoss.region}|${invasionBoss.boss}|${spawnTime}`;
    const participants = await app.inject({
      method: 'GET',
      url: '/api/v1/participants',
      headers: auth(owner.token),
    });
    expect(participants.json()).toEqual({
      data: { [serverOneKey]: ['servervotemember'], [serverTwoKey]: ['servervotemember'] },
    });

    const votes = async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/boss-votes',
        headers: auth(member.token),
      });
      expect(response.statusCode).toBe(200);
      return (
        response.json() as {
          data: Array<{
            voteKey: string;
            invasionServer: number | null;
            invasionServerName: string | null;
            participantCount: number;
            joined: boolean;
            isHistory: boolean;
          }>;
        }
      ).data.map(({ voteKey, invasionServer, invasionServerName, participantCount, joined }) => ({
        voteKey,
        invasionServer,
        invasionServerName,
        participantCount,
        joined,
      }));
    };
    expect(await votes()).toEqual([
      {
        voteKey: serverTwoKey,
        invasionServer: 2,
        invasionServerName: '빵글',
        participantCount: 1,
        joined: true,
      },
      {
        voteKey: serverOneKey,
        invasionServer: 1,
        invasionServerName: '침공1',
        participantCount: 1,
        joined: true,
      },
    ]);

    // Closing server 2's vote does not close server 1's vote.
    const closed = await app.inject({
      method: 'DELETE',
      url: `/api/vote-bosses/${encodeURIComponent(serverTwoKey)}`,
      headers: auth(owner.token),
      payload: { boss: invasionBoss.boss, spawnTime },
    });
    expect(closed.statusCode).toBe(200);
    const closedToggle = await toggle(2);
    expect(closedToggle.statusCode).toBe(409);
    expect((await toggle(1)).json()).toEqual({ data: { joined: false } });

    // A deleted server's vote history and participants stay visible.
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: '/api/v1/invasion-servers/2',
          headers: auth(owner.token),
        })
      ).statusCode,
    ).toBe(204);
    const afterDelete = await votes();
    expect(afterDelete.find((vote) => vote.voteKey === serverTwoKey)).toMatchObject({
      invasionServer: 2,
      invasionServerName: null,
      participantCount: 1,
    });

    const removed = await app.inject({
      method: 'DELETE',
      url: `/api/v1/boss-votes/${encodeURIComponent(serverTwoKey)}`,
      headers: auth(owner.token),
    });
    expect(removed.statusCode).toBe(204);
    expect((await votes()).map((vote) => vote.voteKey)).toEqual([serverOneKey]);
  }, 15_000);
});
