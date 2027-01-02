import { describe, expect, it } from "vitest";

import { nextCheck, ping, rankingNote, speed, stayReason, updateNote, when } from "./format";
import type { Settings, View } from "./view";

const row = { cell: 1, name: "US - Chicago", mbps: 412.4, capped: false, pingMs: 12, full: true };

const settings: Settings = {
  schedule: "every12Hours",
  whenFaster: "switchOrAsk",
  heavierTest: false,
  startWithWindows: true,
  autoUpdate: true,
};

function view(changes: Partial<View>): View {
  return {
    steam: "idle",
    current: null,
    activity: { kind: "idle" },
    last: null,
    offer: null,
    notice: null,
    nextCheck: null,
    original: null,
    settings,
    updates: { version: "0.1.0", source: "direct", available: null },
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

describe("rankingNote", () => {
  const closer = { ...row, mbps: 190, pingMs: 12 };
  const faster = { ...row, cell: 31, name: "US - Seattle", mbps: 200, pingMs: 50 };

  it("says why a region beats one with a higher speed", () => {
    expect(rankingNote([closer, faster])).toBe(
      "US - Chicago goes first. It's about as fast as US - Seattle and responds sooner.",
    );
    expect(rankingNote([faster, closer])).toBe("No other region tested faster.");
  });
});

describe("stayReason", () => {
  const here = { ...row, mbps: 200, pingMs: 30 };
  const other = { ...row, cell: 31, name: "US - Seattle", mbps: 230, pingMs: 32 };

  it("mentions the response time only when the current region answers clearly sooner", () => {
    expect(stayReason(other, here)).toBe(
      "US - Seattle tested 15% faster, but you may not notice a difference that small, and it can change from one check to the next.",
    );
    expect(stayReason({ ...other, pingMs: 50 }, here)).toBe(
      "US - Seattle tested 15% faster, but you may not notice a difference that small. US - Chicago responds 20 ms sooner, which can matter more.",
    );
  });

  it("claims no gain when there is none", () => {
    expect(stayReason({ ...other, mbps: 195, pingMs: 12 }, here)).toBe(
      "US - Seattle is about as fast, so a switch wouldn't get you more speed.",
    );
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
    expect(nextCheck(view({ settings: { ...settings, schedule: "manual" } }), now)).toBe(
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

describe("updateNote", () => {
  const direct = (available: string | null) => ({
    version: "0.1.0",
    source: "direct" as const,
    available,
  });

  it("names the version and who updates it", () => {
    expect(updateNote(view({ updates: { ...direct(null), source: "store" } }))).toBe(
      "Version 0.1.0. Updates come from the Microsoft Store.",
    );
    expect(updateNote(view({ updates: { ...direct("0.2.0"), source: "none" } }))).toBe(
      "Version 0.1.0.",
    );
  });

  it("says when a new version installs", () => {
    expect(updateNote(view({ updates: direct(null) }))).toBe(
      "Version 0.1.0. New versions install while this window is closed.",
    );
    expect(updateNote(view({ updates: direct("0.2.0") }))).toBe(
      "Version 0.1.0. Version 0.2.0 installs once this window is closed.",
    );
    expect(updateNote(view({ updates: direct("0.2.0"), activity: { kind: "updating" } }))).toBe(
      "Installing version 0.2.0. Download Region restarts in a moment.",
    );
  });

  it("only offers a new version when automatic updates are off", () => {
    const manual = { ...settings, autoUpdate: false };
    expect(updateNote(view({ settings: manual, updates: direct(null) }))).toBe(
      "Version 0.1.0. Download Region checks once a day and shows new versions here.",
    );
    expect(updateNote(view({ settings: manual, updates: direct("0.2.0") }))).toBe(
      "Version 0.1.0. Version 0.2.0 is ready to install.",
    );
  });
});
