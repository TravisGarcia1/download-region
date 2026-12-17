import { describe, expect, it } from "vitest";

import { nextCheck, ping, speed, when } from "./format";
import type { View } from "./view";

const row = { cell: 1, name: "US - Chicago", mbps: 412.4, capped: false, pingMs: 12 };

function view(changes: Partial<View>): View {
  return {
    steam: "idle",
    current: null,
    activity: { kind: "idle" },
    last: null,
    offer: null,
    notice: null,
    nextCheck: null,
    settings: { schedule: "every12Hours", startWithWindows: true },
    ...changes,
  };
}

describe("speed", () => {
  it("rounds and marks a capped reading as a lower bound", () => {
    expect(speed(row)).toBe("412 Mbps");
    expect(speed({ ...row, mbps: 1266.2, capped: true })).toBe("1,266+ Mbps");
    expect(speed({ ...row, mbps: null })).toBe("no reading");
  });
});

describe("ping", () => {
  it("leaves the cell empty without a reading", () => {
    expect(ping(row)).toBe("12 ms");
    expect(ping({ ...row, pingMs: null })).toBe("");
  });
});

describe("when", () => {
  const now = new Date(2026, 11, 17, 19, 30);
  const at = (date: Date) => date.getTime() / 1000;

  it("names today, tomorrow and yesterday", () => {
    expect(when(at(new Date(2026, 11, 17, 7, 5)), now)).toBe("today at 7:05 AM");
    expect(when(at(new Date(2026, 11, 18, 7, 5)), now)).toBe("tomorrow at 7:05 AM");
    expect(when(at(new Date(2026, 11, 16, 23, 0)), now)).toBe("yesterday at 11:00 PM");
    expect(when(at(new Date(2026, 11, 14, 9, 0)), now)).toBe("Monday, Dec 14 at 9:00 AM");
  });
});

describe("nextCheck", () => {
  const now = new Date(2026, 11, 17, 19, 30);

  it("says when checks are off or due", () => {
    expect(nextCheck(view({ settings: { schedule: "manual", startWithWindows: true } }), now)).toBe(
      "Automatic checks are off.",
    );
    expect(nextCheck(view({ nextCheck: now.getTime() / 1000 - 5 }), now)).toBe(
      "Next check starts in a moment.",
    );
    expect(
      nextCheck(view({ nextCheck: new Date(2026, 11, 18, 7, 30).getTime() / 1000 }), now),
    ).toBe("Next check tomorrow at 7:30 AM.");
  });
});
