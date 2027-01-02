import { SPEED_TIE, type RegionResult } from "./rank";

// Only two full tests are compared as a percentage. A short download reads lower than a full one.
export function gainText(ranked: readonly RegionResult[]): string {
  const top = ranked[0];
  const answered = ranked.filter((r) => r.pingMs !== undefined);
  const quickest = answered.reduce<RegionResult | undefined>(
    (best, r) => ((r.pingMs ?? Infinity) < (best?.pingMs ?? Infinity) ? r : best),
    undefined,
  );
  if (!top?.mbps || !quickest) return "";
  const { mbps, pingMs = 0 } = top;
  const faster = ranked.find((r) => (r.mbps ?? 0) > mbps);
  if (faster && pingMs < (faster.pingMs ?? 0)) {
    return `About as fast as ${faster.region.name}, and quicker to answer.`;
  }
  if (quickest === top) return "It was also the quickest to answer.";
  const { name } = quickest.region;
  if (quickest.mbps === undefined) {
    const slower = (quickest.shortMbps ?? Infinity) < (top.shortMbps ?? 0) * SPEED_TIE;
    return slower ? `${name} answered quicker but downloaded slower.` : "";
  }
  if (quickest.capped) return "";
  if (quickest.mbps >= mbps * SPEED_TIE) {
    return `About the same speed as ${name}, the quickest to answer.`;
  }
  const percent = Math.floor((mbps / quickest.mbps - 1) * 100);
  const amount = top.capped ? `At least ${String(percent)}%` : `${String(percent)}%`;
  return `${amount} faster than ${name}, the quickest to answer.`;
}
