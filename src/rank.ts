import type { RegionServers } from "./regions";

export interface RegionResult {
  region: RegionServers;
  pingMs: number | undefined;
  mbps: number | undefined;
}

const TIE_MS = 5;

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

export function rankRegions(results: readonly RegionResult[]): RegionResult[] {
  const byPing = rankByPing(results);
  const measured = byPing
    .filter((r) => r.mbps !== undefined)
    .sort((a, b) => (b.mbps ?? 0) - (a.mbps ?? 0));
  return [...measured, ...byPing.filter((r) => r.mbps === undefined)];
}
