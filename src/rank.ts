import type { RegionServers } from "./regions";

export interface RegionResult {
  region: RegionServers;
  pingMs: number | undefined;
  mbps: number | undefined;
  capped?: boolean;
  shortMbps?: number | undefined;
}

const TIE_MS = 5;
// Back-to-back runs on one line differed by up to about 25%, so speeds within 15% count as equal.
const SPEED_TIE = 0.85;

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
// would be down to chance. Near-equal ones go to the quicker answer, as in the final ranking.
export function pickForFullTest(results: readonly RegionResult[], count: number): RegionResult[] {
  const sampled = rankByPing(results).filter((r) => r.shortMbps !== undefined);
  const top = Math.max(0, ...sampled.map((r) => r.shortMbps ?? 0));
  const near = sampled.filter((r) => (r.shortMbps ?? 0) >= top * SPEED_TIE);
  const rest = rankByShortSpeed(sampled.filter((r) => !near.includes(r)));
  return [...near, ...rest].slice(0, count);
}

export function sameSpeedAsTop(results: readonly RegionResult[]): RegionResult[] {
  const measured = rankByPing(results).filter((r) => r.mbps !== undefined);
  const top = Math.max(0, ...measured.map((r) => r.mbps ?? 0));
  return measured.filter((r) => r.capped === true || (r.mbps ?? 0) >= top * SPEED_TIE);
}

export function rankRegions(results: readonly RegionResult[]): RegionResult[] {
  const byPing = rankByPing(results);
  const measured = byPing.filter((r) => r.mbps !== undefined);
  const near = sameSpeedAsTop(results);
  const rest = measured
    .filter((r) => !near.includes(r))
    .sort((a, b) => (b.mbps ?? 0) - (a.mbps ?? 0));
  return [...near, ...rest, ...rankByShortSpeed(byPing.filter((r) => r.mbps === undefined))];
}
