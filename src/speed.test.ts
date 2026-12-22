import { describe, expect, it } from "vitest";
import { average, bytesBetween, isStable, regionsAtOnce, summarize, type Transfer } from "./speed";

const MB = 1_000_000;
const t = (start: number, end: number, bytes = MB): Transfer => ({ start, end, bytes });

function steady(mbps: number, untilMs: number, chunkMs = 100): Transfer[] {
  const bytes = (mbps * 1e6 * chunkMs) / 8 / 1000;
  const out: Transfer[] = [];
  for (let at = 0; at < untilMs; at += chunkMs) out.push(t(at, at + chunkMs, bytes));
  return out;
}

describe("bytesBetween", () => {
  it("counts only the share of a chunk that arrived inside the window", () => {
    expect(bytesBetween([t(0, 2000)], 1000, 3000)).toBe(MB / 2);
    expect(bytesBetween([t(1200, 1800)], 1000, 2000)).toBe(MB);
    expect(bytesBetween([t(0, 900)], 1000, 2000)).toBe(0);
  });
});

describe("summarize", () => {
  it("leaves out the first second of ramp-up", () => {
    const ramp = steady(20, 1000);
    const rest = steady(200, 3000).filter((x) => x.start >= 1000);
    expect(summarize([...ramp, ...rest], 3000)).toBe(200);
  });

  it("does not overstate a slow chunk that started during the ramp", () => {
    const tenMbps = [t(0, 2000, 2.5 * MB), t(2000, 4000, 2.5 * MB)];
    expect(summarize(tenMbps, 4000)).toBe(10);
  });

  it("falls back to the whole run when it ends inside the first second", () => {
    expect(summarize([t(0, 800, MB)], 800)).toBe(10);
  });

  it("counts only the part of a long chunk that arrived before the stop", () => {
    const run = [...steady(100, 3000), t(3000, 9000, 50 * MB)];
    expect(summarize(run, 3000)).toBe(100);
  });

  it("returns nothing before any data has arrived", () => {
    expect(summarize([], 3000)).toBeUndefined();
    expect(summarize([t(0, 500)], 0)).toBeUndefined();
  });
});

describe("isStable", () => {
  it("waits for the minimum run time", () => {
    expect(isStable(steady(100, 2500), 2500)).toBe(false);
  });

  it("stops once two one-second windows agree within 10%", () => {
    expect(isStable(steady(100, 3000), 3000)).toBe(true);
  });

  it("keeps going while the rate is still climbing", () => {
    const climbing = [...steady(50, 2000), ...steady(100, 3000).filter((x) => x.start >= 2000)];
    expect(isStable(climbing, 3000)).toBe(false);
  });
});

describe("average", () => {
  it("counts the ramp-up, so it reads at or below the steady speed", () => {
    const transfers = [t(0, 1000, MB), t(1000, 2000, 2 * MB)];
    expect(average(transfers, 2000)).toBe(12);
    expect(summarize(transfers, 2000)).toBe(16);
  });

  it("leaves out chunks that finished after the end", () => {
    expect(average([t(0, 500), t(0, 3000)], 1000)).toBe(8);
  });

  it("has no reading without finished chunks", () => {
    expect(average([], 1000)).toBeUndefined();
  });
});

describe("regionsAtOnce", () => {
  it("tests one region at a time until the line shows room for more", () => {
    expect(regionsAtOnce(0)).toBe(1);
    expect(regionsAtOnce(49)).toBe(1);
  });

  it("adds regions as the line gets faster, up to 4", () => {
    expect(regionsAtOnce(50)).toBe(2);
    expect(regionsAtOnce(80)).toBe(3);
    expect(regionsAtOnce(900)).toBe(4);
  });
});
