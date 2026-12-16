import { Type, type Static } from '@sinclair/typebox';

import {
  INVASION_SERVER_NAME_MAX_LENGTH,
  MAX_INVASION_SERVER_SLOT,
  MIN_INVASION_SERVER_SLOT,
} from './invasion-servers.types';

export const invasionServerSlotSchema = Type.Integer({
  minimum: MIN_INVASION_SERVER_SLOT,
  maximum: MAX_INVASION_SERVER_SLOT,
});

const invasionServerSchema = Type.Object({
  slot: invasionServerSlotSchema,
  name: Type.String({ minLength: 1, maxLength: INVASION_SERVER_NAME_MAX_LENGTH }),
});

export const invasionServerNameBodySchema = Type.Object(
  { name: Type.String({ minLength: 1, maxLength: INVASION_SERVER_NAME_MAX_LENGTH * 2 }) },
  { additionalProperties: false },
);
export const invasionServerParamsSchema = Type.Object(
  { slot: invasionServerSlotSchema },
  { additionalProperties: false },
);

export const invasionServerListResponseSchema = Type.Object({
  data: Type.Array(invasionServerSchema),
});
export const invasionServerResponseSchema = Type.Object({ data: invasionServerSchema });
export const noContentResponseSchema = Type.Null();

export type InvasionServerNameBody = Static<typeof invasionServerNameBodySchema>;
export type InvasionServerParams = Static<typeof invasionServerParamsSchema>;
