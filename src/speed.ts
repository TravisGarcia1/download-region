export interface Transfer {
  start: number;
  end: number;
  bytes: number;
}

export const RAMP_MS = 1000;
export const MIN_MS = 3000;
const STABLE_RATIO = 0.1;
const MAX_REGIONS_AT_ONCE = 4;
// Regions that download together share the line. With less room than this each, a slow line would
// make a good region and a poor one read the same, and its chunks could time out.
const MBPS_PER_REGION = 25;

const toMbps = (bytes: number, ms: number) => Math.round((bytes * 8) / ms / 1000);

// A chunk's bytes are spread evenly over its transfer, so a slow chunk that straddles a window
// edge only counts the part that arrived inside the window.
export function bytesBetween(transfers: readonly Transfer[], from: number, to: number): number {
  let sum = 0;
  for (const t of transfers) {
    const overlap = Math.min(t.end, to) - Math.max(t.start, from);
    if (overlap <= 0) continue;
    sum += t.end > t.start ? (t.bytes * overlap) / (t.end - t.start) : t.bytes;
  }
  return sum;
}

export function isStable(transfers: readonly Transfer[], now: number): boolean {
  if (now < MIN_MS) return false;
  const last = bytesBetween(transfers, now - 1000, now);
  const before = bytesBetween(transfers, now - 2000, now - 1000);
  return before > 0 && Math.abs(last - before) / before <= STABLE_RATIO;
}

// `until` must be a time by which every request that started earlier has finished. Otherwise
// bytes still in flight are missing from the windows and a slow line looks slower than it is.
export function summarize(transfers: readonly Transfer[], until: number): number | undefined {
  if (until <= 0) return undefined;
  const steady = bytesBetween(transfers, RAMP_MS, until);
  if (until > RAMP_MS && steady > 0) return toMbps(steady, until - RAMP_MS);
  return average(transfers, until);
}

// Every byte over the whole run, ramp-up included, so it can only understate the line.
export function average(transfers: readonly Transfer[], until: number): number | undefined {
  if (until <= 0) return undefined;
  const total = transfers.reduce((sum, t) => (t.end <= until ? sum + t.bytes : sum), 0);
  return total > 0 ? toMbps(total, until) : undefined;
}

export function regionsAtOnce(lineMbps: number): number {
  return Math.min(MAX_REGIONS_AT_ONCE, Math.max(1, Math.floor(lineMbps / MBPS_PER_REGION)));
}
