import { Type } from '@sinclair/typebox';

const bossIdSchema = Type.Integer({ minimum: 1 });
const shortTextSchema = Type.String({ minLength: 1, maxLength: 100 });
const colorSchema = Type.Union([Type.String({ pattern: '^#[0-9A-Fa-f]{6}$' }), Type.Null()]);

const v1BossSchema = Type.Object({
  id: bossIdSchema,
  type: shortTextSchema,
  region: shortTextSchema,
  boss: shortTextSchema,
  cooldownHours: Type.Number({ minimum: 0, maximum: 1000 }),
  timeText: Type.Union([Type.String(), Type.Null()]),
  days: Type.Array(Type.String()),
  color: colorSchema,
  effectiveAt: Type.Optional(Type.Integer({ minimum: 0 })),
  sortOrder: Type.Integer({ minimum: 0 }),
});

const legacyBossSchema = Type.Object({
  id: bossIdSchema,
  type: shortTextSchema,
  region: shortTextSchema,
  boss: shortTextSchema,
  cooldown: Type.Number({ minimum: 0, maximum: 1000 }),
  timeStr: Type.Union([Type.String(), Type.Null()]),
  days: Type.Union([Type.String(), Type.Null()]),
  color: colorSchema,
  effectiveAt: Type.Optional(Type.Integer({ minimum: 0 })),
  sort_order: Type.Integer({ minimum: 0 }),
});

export const v1BossListResponseSchema = Type.Object({ data: Type.Array(v1BossSchema) });
export const legacyBossListResponseSchema = Type.Array(legacyBossSchema);
