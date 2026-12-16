import type { FastifyInstance, FastifyRequest } from 'fastify';

import { API_PREFIX } from '../../config/constants';
import { AppError } from '../../shared/errors/app-error';
import { success } from '../../shared/http/response';
import { InvasionServersRepository } from './invasion-servers.repository';
import {
  invasionServerListResponseSchema,
  invasionServerNameBodySchema,
  invasionServerParamsSchema,
  invasionServerResponseSchema,
  noContentResponseSchema,
  type InvasionServerNameBody,
  type InvasionServerParams,
} from './invasion-servers.schema';
import { InvasionServersService } from './invasion-servers.service';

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

export const registerInvasionServerRoutes = async (app: FastifyInstance): Promise<void> => {
  const service = new InvasionServersService(new InvasionServersRepository(app.db));
  const url = `${API_PREFIX}/invasion-servers`;
  const config = { responseStyle: 'v1' as const };

  app.get(
    url,
    {
      config,
      preHandler: app.authenticate,
      schema: { tags: ['invasion-servers'], response: { 200: invasionServerListResponseSchema } },
    },
    async (request, reply) => {
      const identity = identityFromRequest(request);
      return reply.send(success(service.getServers(identity.userId, identity.guildId)));
    },
  );

  app.post(
    url,
    {
      config,
      preHandler: app.authenticate,
      schema: {
        tags: ['invasion-servers'],
        body: invasionServerNameBodySchema,
        response: { 201: invasionServerResponseSchema },
      },
    },
    async (request, reply) => {
      const identity = identityFromRequest(request);
      const server = service.createServer(
        identity.userId,
        identity.guildId,
        (request.body as InvasionServerNameBody).name,
      );
      return reply.code(201).send(success(server));
    },
  );

  app.patch(
    `${url}/:slot`,
    {
      config,
      preHandler: app.authenticate,
      schema: {
        tags: ['invasion-servers'],
        params: invasionServerParamsSchema,
        body: invasionServerNameBodySchema,
        response: { 200: invasionServerResponseSchema },
      },
    },
    async (request, reply) => {
      const identity = identityFromRequest(request);
      const server = service.renameServer(
        identity.userId,
        identity.guildId,
        (request.params as InvasionServerParams).slot,
        (request.body as InvasionServerNameBody).name,
      );
      return reply.send(success(server));
    },
  );

  app.delete(
    `${url}/:slot`,
    {
      config,
      preHandler: app.authenticate,
      schema: {
        tags: ['invasion-servers'],
        params: invasionServerParamsSchema,
        response: { 204: noContentResponseSchema },
      },
    },
    async (request, reply) => {
      const identity = identityFromRequest(request);
      service.deleteServer(
        identity.userId,
        identity.guildId,
        (request.params as InvasionServerParams).slot,
      );
      return reply.code(204).send();
    },
  );
};
