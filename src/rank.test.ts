import { describe, expect, it } from "vitest";
import { median, rankByPing, rankRegions, sameSpeedAsTop, type RegionResult } from "./rank";

const result = (
  name: string,
  pingMs: number | undefined,
  load = 50,
  mbps?: number,
): RegionResult => ({
  region: { cell: 0, name, load, hosts: [] },
  pingMs,
  mbps,
});

describe("median", () => {
  it("handles odd, even and empty input", () => {
    expect(median([30, 10, 20])).toBe(20);
    expect(median([40, 10, 20, 30])).toBe(25);
    expect(median([])).toBeUndefined();
  });
});

describe("rankByPing", () => {
  it("puts the lowest ping first and silent regions last", () => {
    const ranked = rankByPing([result("slow", 120), result("down", undefined), result("fast", 20)]);
    expect(ranked.map((r) => r.region.name)).toEqual(["fast", "slow", "down"]);
  });

  it("breaks near ties by server load", () => {
    const ranked = rankByPing([result("busy", 20, 90), result("quiet", 23, 30)]);
    expect(ranked.map((r) => r.region.name)).toEqual(["quiet", "busy"]);
  });

  it("keeps a consistent order when loads are equal", () => {
    const ranked = rankByPing([result("c", 28), result("b", 24), result("a", 17)]);
    expect(ranked.map((r) => r.region.name)).toEqual(["a", "b", "c"]);
  });

  it("does not mutate its input", () => {
    const input = [result("b", 50), result("a", 10)];
    rankByPing(input);
    expect(input[0]?.region.name).toBe("b");
  });
});

describe("rankRegions", () => {
  it("puts measured download speed ahead of response time", () => {
    const ranked = rankRegions([
      result("closest", 10, 50, 80),
      result("unmeasured", 30),
      result("fastest", 20, 50, 300),
    ]);
    expect(ranked.map((r) => r.region.name)).toEqual(["fastest", "closest", "unmeasured"]);
  });

  it("treats speeds within 15% as a tie and prefers the lower response time", () => {
    const ranked = rankRegions([
      result("far", 150, 50, 240),
      result("near", 20, 50, 225),
      result("slow", 10, 50, 120),
    ]);
    expect(ranked.map((r) => r.region.name)).toEqual(["near", "far", "slow"]);
  });

  it("counts a capped reading as tied with the top speed", () => {
    const capped = { ...result("capped", 40, 50, 280), capped: true };
    const ranked = rankRegions([result("top", 60, 50, 400), capped]);
    expect(ranked.map((r) => r.region.name)).toEqual(["capped", "top"]);
  });
});

describe("sameSpeedAsTop", () => {
  it("returns the regions tied with the top speed, quickest answer first", () => {
    const tied = sameSpeedAsTop([
      result("far", 150, 50, 240),
      result("near", 20, 50, 225),
      result("slow", 10, 50, 120),
      result("unmeasured", 5),
    ]);
    expect(tied.map((r) => r.region.name)).toEqual(["near", "far"]);
  });

  it("returns only the top region when nothing is close to it", () => {
    const tied = sameSpeedAsTop([result("top", 30, 50, 400), result("slow", 10, 50, 120)]);
    expect(tied.map((r) => r.region.name)).toEqual(["top"]);
  });
});
