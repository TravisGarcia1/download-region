import type { RegionServers } from "./regions";

export interface RegionResult {
  region: RegionServers;
  pingMs: number | undefined;
  mbps: number | undefined;
  capped?: boolean;
  shortMbps?: number | undefined;
}

const TIE_MS = 5;
// Back-to-back runs on one line differed by up to about 25%, so close speeds count as equal.
const FULL_TIE = 0.9;
const SHORT_TIE = 0.85;
const WORTH_SWITCHING = 1.2;

const pingOf = (r: RegionResult) => r.pingMs ?? Infinity;

export function median(values: readonly number[]): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const hi = sorted[mid] ?? 0;
  return sorted.length % 2 ? hi : ((sorted[mid - 1] ?? hi) + hi) / 2;
}

export function rankByPing(results: readonly RegionResult[]): RegionResult[] {
  return [...results].sort((a, b) => {
    if (a.pingMs === undefined) return b.pingMs === undefined ? 0 : 1;
    if (b.pingMs === undefined) return -1;
    const bucket = Math.floor(a.pingMs / TIE_MS) - Math.floor(b.pingMs / TIE_MS);
    return bucket || a.region.load - b.region.load || a.pingMs - b.pingMs;
  });
}

export function rankByShortSpeed(results: readonly RegionResult[]): RegionResult[] {
  const byPing = rankByPing(results);
  const sampled = byPing
    .filter((r) => r.shortMbps !== undefined)
    .sort((a, b) => (b.shortMbps ?? 0) - (a.shortMbps ?? 0));
  return [...sampled, ...byPing.filter((r) => r.shortMbps === undefined)];
}

// On a line every region can fill, short downloads all read about the same and the top few
// would be down to chance. Near-equal ones go to the quicker answer.
export function pickForFullTest(results: readonly RegionResult[], count: number): RegionResult[] {
  const sampled = rankByPing(results).filter((r) => r.shortMbps !== undefined);
  const top = Math.max(0, ...sampled.map((r) => r.shortMbps ?? 0));
  const near = sampled.filter((r) => (r.shortMbps ?? 0) >= top * SHORT_TIE);
  const rest = rankByShortSpeed(sampled.filter((r) => !near.includes(r)));
  return [...near, ...rest].slice(0, count);
}

function winner(fastestFirst: readonly RegionResult[]): RegionResult | undefined {
  const top = fastestFirst[0]?.mbps ?? 0;
  const tied = fastestFirst.filter((r) => (r.mbps ?? 0) >= top * FULL_TIE);
  const quickest = Math.min(...tied.map(pingOf));
  return tied.find((r) => pingOf(r) <= quickest + TIE_MS);
}

export function rankRegions(results: readonly RegionResult[]): RegionResult[] {
  const measured = results
    .filter((r) => r.mbps !== undefined)
    .sort((a, b) => (b.mbps ?? 0) - (a.mbps ?? 0) || pingOf(a) - pingOf(b));
  const first = winner(measured);
  return [
    ...measured.filter((r) => r === first),
    ...measured.filter((r) => r !== first),
    ...rankByShortSpeed(results.filter((r) => r.mbps === undefined)),
  ];
}

export function closeBehind(ranked: readonly RegionResult[]): RegionResult[] {
  const [first, ...rest] = ranked;
  const best = first?.mbps;
  return best === undefined
    ? []
    : rest.filter((r) => r.mbps !== undefined && best < r.mbps * WORTH_SWITCHING);
}

export const respondsSooner = (a: RegionResult, b: RegionResult) => pingOf(a) < pingOf(b) - TIE_MS;
