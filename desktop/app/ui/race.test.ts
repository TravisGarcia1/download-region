import { describe, expect, it } from "vitest";

import { panel, pick, shares } from "./race";
import type { Row, View } from "./view";

const row = (cell: number, mbps: number | null): Row => ({
  cell,
  name: `Region ${String(cell)}`,
  mbps,
  capped: false,
  pingMs: 10,
  full: true,
});

const region = (cell: number) => ({ cell, name: `Region ${String(cell)}` });
const offer = { to: region(31), from: region(1), at: 0, deferred: false, small: false };
const last = {
  at: 0,
  current: 1,
  best: 1,
  rows: [row(31, 220), row(1, 200)],
  duringDownload: false,
};
const checking = {
  kind: "checking",
  round: "short",
  done: 1,
  total: 24,
  rows: [row(1, 200)],
  testing: 31,
} as const;

function view(changes: Partial<Pick<View, "activity" | "last" | "offer">>) {
  return { activity: { kind: "idle" }, last, offer: null, ...changes } as View;
}

describe("pick", () => {
  it("points at the recommended region, even when another tested a little faster", () => {
    expect(pick(view({ offer: { ...offer, small: true } }))).toBe(1);
  });

  it("falls back to the first result for checks saved by older versions", () => {
    expect(pick(view({ last: { ...last, best: null } }))).toBe(31);
  });

  it("points nowhere when no full test finished", () => {
    const rows = [{ ...row(31, 220), full: false }];
    expect(pick(view({ last: { ...last, best: null, rows } }))).toBeUndefined();
  });

  it("points nowhere before the first check and while one runs", () => {
    expect(pick(view({ last: null }))).toBeUndefined();
    expect(pick(view({ activity: { ...checking, rows: [...checking.rows] } }))).toBeUndefined();
  });
});

describe("panel", () => {
  it("shows an offer only when a switch is recommended or under way", () => {
    expect(panel(view({ offer }))).toBe("offer");
    expect(panel(view({ offer: { ...offer, small: true } }))).toBe("standing");
    expect(panel(view({ offer: { ...offer, deferred: true } }))).toBe("standing");
    expect(
      panel(
        view({ offer: { ...offer, small: true }, activity: { kind: "switching", slow: false } }),
      ),
    ).toBe("offer");
    expect(panel(view({ offer, activity: { ...checking, rows: [] } }))).toBe("checking");
  });
});

describe("shares", () => {
  it("fills the lane of the fastest region once a check is finished", () => {
    expect(shares(last.rows, true)).toEqual(
      new Map([
        [31, 1],
        [1, 200 / 220],
      ]),
    );
  });

  it("keeps one scale while similar speeds come in, and handles missing readings", () => {
    expect(shares([row(1, 200)], false).get(1)).toBe(shares(last.rows, false).get(1));
    expect(shares([row(1, null)], false).get(1)).toBe(0);
  });
});
