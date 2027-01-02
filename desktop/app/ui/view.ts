import { z } from "zod/mini";

const region = z.object({ cell: z.int(), name: z.string() });

const row = z.object({
  cell: z.int(),
  name: z.string(),
  mbps: z.nullable(z.number()),
  capped: z.boolean(),
  pingMs: z.nullable(z.number()),
  full: z.boolean(),
});

const activity = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("idle") }),
  z.object({
    kind: z.literal("checking"),
    round: z.enum(["short", "full"]),
    done: z.int(),
    total: z.int(),
    testing: z.nullable(z.int()),
    rows: z.array(row),
  }),
  z.object({ kind: z.literal("switching"), slow: z.boolean() }),
  z.object({ kind: z.literal("updating") }),
]);

export const schedules = ["every6Hours", "every12Hours", "daily", "manual"] as const;
export const whenFasterChoices = ["switchOrAsk", "switchQuietly", "showOnly"] as const;

const settings = z.object({
  schedule: z.enum(schedules),
  whenFaster: z.enum(whenFasterChoices),
  heavierTest: z.boolean(),
  startWithWindows: z.boolean(),
  autoUpdate: z.boolean(),
});

export const viewSchema = z.object({
  steam: z.enum(["missing", "closed", "idle", "downloading", "playing", "unknown"]),
  current: z.nullable(region),
  activity,
  last: z.nullable(
    z.object({
      at: z.number(),
      current: z.nullable(z.int()),
      best: z.nullable(z.int()),
      rows: z.array(row),
      duringDownload: z.boolean(),
    }),
  ),
  offer: z.nullable(
    z.object({
      to: region,
      from: region,
      at: z.number(),
      deferred: z.boolean(),
      small: z.boolean(),
    }),
  ),
  notice: z.nullable(z.string()),
  nextCheck: z.nullable(z.number()),
  settings,
  original: z.nullable(z.object({ region: z.nullable(region) })),
  updates: z.object({
    version: z.string(),
    source: z.enum(["store", "direct", "none"]),
    available: z.nullable(z.string()),
  }),
});

export type View = z.infer<typeof viewSchema>;
export type Row = z.infer<typeof row>;
export type Settings = z.infer<typeof settings>;
