import type { FastifyInstance, FastifyRequest } from 'fastify';

import { API_PREFIX } from '../../config/constants';
import { AppError } from '../../shared/errors/app-error';
import { success } from '../../shared/http/response';
import { BossesRepository } from './bosses.repository';
import { legacyBossListResponseSchema, v1BossListResponseSchema } from './bosses.schema';
import { BossesService } from './bosses.service';
import type { BossDefinition } from './bosses.types';

type ResponseStyle = 'v1' | 'legacy';
const routeConfig = (responseStyle: ResponseStyle) => ({ responseStyle });

const identityFromRequest = (request: FastifyRequest): { userId: number; guildId: number } => {
  const userId = Number(request.user.sub);
  const guildId = request.user.guildId;
  if (
    !Number.isSafeInteger(userId) ||
    userId < 1 ||
    !Number.isSafeInteger(guildId) ||
    guildId < 1
  ) {
    throw new AppError('UNAUTHORIZED', '인증이 필요합니다.', 401);
  }
  return { userId, guildId };
};

const toV1Boss = (definition: BossDefinition) => ({
  id: definition.id,
  type: definition.type,
  region: definition.region,
  boss: definition.boss,
  cooldownHours: definition.cooldownHours,
  timeText: definition.timeText,
  days: definition.days?.split(',').filter(Boolean) ?? [],
  color: definition.color,
  effectiveAt: definition.effectiveAt,
  sortOrder: definition.sortOrder,
});

const toLegacyBoss = (definition: BossDefinition) => ({
  id: definition.id,
  type: definition.type,
  region: definition.region,
  boss: definition.boss,
  cooldown: definition.cooldownHours,
  timeStr: definition.timeText,
  days: definition.days,
  color: definition.color,
  effectiveAt: definition.effectiveAt,
  sort_order: definition.sortOrder,
});

export const registerBossRoutes = async (app: FastifyInstance): Promise<void> => {
  const service = new BossesService(new BossesRepository(app.db));

  const changedGuilds = service.syncAllGuilds();
  if (changedGuilds.length > 0) {
    app.log.info({ changedGuilds }, 'Synchronized guild boss definitions to the server catalog');
  }

  const registerRoutes = (
    urls: { base: string; reorder: string; reset: string },
    style: ResponseStyle,
  ): void => {
    app.get(
      urls.base,
      {
        config: routeConfig(style),
        preHandler: app.authenticate,
        schema: {
          tags: ['bosses'],
          response: {
            200: style === 'v1' ? v1BossListResponseSchema : legacyBossListResponseSchema,
          },
        },
      },
      async (request, reply) => {
        const identity = identityFromRequest(request);
        const definitions = service.getDefinitions(identity.userId, identity.guildId);
        return reply.send(
          style === 'v1' ? success(definitions.map(toV1Boss)) : definitions.map(toLegacyBoss),
        );
      },
    );

    // The boss list is managed by the server. The former mutation routes stay
    // registered so older clients get a clear 409 instead of a 404. They have
    // no body or params schema, so every authenticated call gets the same answer.
    const rejectMutation = async (request: FastifyRequest): Promise<never> => {
      identityFromRequest(request);
      return service.rejectCatalogMutation();
    };
    const mutationOptions = {
      config: routeConfig(style),
      preHandler: app.authenticate,
    };

    app.post(urls.base, mutationOptions, rejectMutation);
    app.delete(`${urls.base}/:id`, mutationOptions, rejectMutation);
    app.route({
      method: style === 'v1' ? 'PUT' : 'POST',
      url: urls.reorder,
      ...mutationOptions,
      handler: rejectMutation,
    });
    app.post(urls.reset, mutationOptions, rejectMutation);
  };

  registerRoutes(
    {
      base: `${API_PREFIX}/bosses`,
      reorder: `${API_PREFIX}/bosses/order`,
      reset: `${API_PREFIX}/bosses/reset`,
    },
    'v1',
  );
  registerRoutes(
    {
      base: '/api/custom-bosses',
      reorder: '/api/custom-bosses/reorder',
      reset: '/api/admin/reset-bosses',
    },
    'legacy',
  );
};
