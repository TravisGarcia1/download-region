import { describe, expect, it } from "vitest";
import {
  closeBehind,
  median,
  pickForFullTest,
  rankByPing,
  rankByShortSpeed,
  rankRegions,
  respondsSooner,
  type RegionResult,
} from "./rank";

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

const sampled = (name: string, pingMs: number, shortMbps: number): RegionResult => ({
  ...result(name, pingMs),
  shortMbps,
});

describe("rankByShortSpeed", () => {
  it("puts the fastest short download first, whatever its response time", () => {
    const ranked = rankByShortSpeed([
      sampled("near", 10, 40),
      sampled("far", 90, 120),
      sampled("middle", 40, 80),
    ]);
    expect(ranked.map((r) => r.region.name)).toEqual(["far", "middle", "near"]);
  });

  it("breaks equal speeds by response time and keeps regions without a download last", () => {
    const ranked = rankByShortSpeed([
      result("no download", 5),
      sampled("slower answer", 60, 100),
      result("silent", undefined),
      sampled("quicker answer", 20, 100),
    ]);
    expect(ranked.map((r) => r.region.name)).toEqual([
      "quicker answer",
      "slower answer",
      "no download",
      "silent",
    ]);
  });
});

describe("pickForFullTest", () => {
  it("picks the quickest to answer when every short download reads about the same", () => {
    const picked = pickForFullTest(
      [
        sampled("Warsaw", 120, 52),
        sampled("Chicago", 12, 48),
        sampled("Tokyo", 160, 51),
        sampled("Dallas", 30, 47),
        sampled("Seattle", 55, 50),
        result("silent", undefined),
      ],
      3,
    );
    expect(picked.map((r) => r.region.name)).toEqual(["Chicago", "Dallas", "Seattle"]);
  });

  it("picks a farther region when its short download is clearly faster", () => {
    const picked = pickForFullTest(
      [sampled("near", 10, 40), sampled("far", 90, 120), sampled("middle", 40, 80)],
      2,
    );
    expect(picked.map((r) => r.region.name)).toEqual(["far", "middle"]);
  });

  it("leaves out regions without a short download", () => {
    const picked = pickForFullTest([result("no download", 5), sampled("sampled", 50, 30)], 3);
    expect(picked.map((r) => r.region.name)).toEqual(["sampled"]);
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

  it("treats speeds within 10% as a tie and prefers the one that answers clearly sooner", () => {
    const ranked = rankRegions([
      result("far", 150, 50, 240),
      result("near", 20, 50, 216),
      result("slow", 10, 50, 215),
    ]);
    expect(ranked.map((r) => r.region.name)).toEqual(["near", "far", "slow"]);
  });

  it("picks the higher speed when tied regions answer within 5 ms, whatever their load", () => {
    const ranked = rankRegions([
      result("quieter", 34, 10, 190),
      result("faster", 39, 90, 200),
      result("6 ms later", 40, 10, 205),
    ]);
    expect(ranked.map((r) => r.region.name)).toEqual(["faster", "6 ms later", "quieter"]);
  });

  it("lists the regions after the winner by speed", () => {
    const ranked = rankRegions([
      result("winner", 20, 50, 190),
      result("third", 30, 50, 195),
      result("second", 60, 50, 200),
    ]);
    expect(ranked.map((r) => r.region.name)).toEqual(["winner", "second", "third"]);
  });

  it("ranks the regions without a full test by their short download", () => {
    const ranked = rankRegions([
      result("tested", 30, 50, 200),
      sampled("short slow", 10, 30),
      result("no download", 5),
      sampled("short fast", 70, 90),
    ]);
    expect(ranked.map((r) => r.region.name)).toEqual([
      "tested",
      "short fast",
      "short slow",
      "no download",
    ]);
  });

  it("ranks readings that hit the data limit by their speed", () => {
    const capped = (name: string, pingMs: number, mbps: number) => ({
      ...result(name, pingMs, 50, mbps),
      capped: true,
    });
    const ranked = rankRegions([
      capped("near", 20, 142),
      capped("tied", 40, 190),
      capped("far", 60, 203),
    ]);
    expect(ranked.map((r) => r.region.name)).toEqual(["tied", "far", "near"]);
  });
});

describe("closeBehind", () => {
  it("returns the other tested regions the winner beats by less than 20%", () => {
    const ranked = [
      result("winner", 20, 50, 240),
      result("faster but later", 60, 50, 250),
      result("close", 30, 50, 201),
      result("20% slower", 30, 50, 200),
      result("unmeasured", 10),
    ];
    expect(closeBehind(ranked).map((r) => r.region.name)).toEqual(["faster but later", "close"]);
  });

  it("returns nothing without a full test", () => {
    expect(closeBehind([result("a", 10), result("b", 20)])).toEqual([]);
  });
});

describe("respondsSooner", () => {
  it("needs more than 5 ms", () => {
    expect(respondsSooner(result("a", 24), result("b", 30))).toBe(true);
    expect(respondsSooner(result("a", 25), result("b", 30))).toBe(false);
  });
});
