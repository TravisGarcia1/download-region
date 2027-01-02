import { describe, expect, it } from "vitest";
import { gainText } from "./gain";
import type { RegionResult } from "./rank";

function result(name: string, pingMs: number, speeds: Partial<RegionResult> = {}): RegionResult {
  return { region: { cell: 1, name, load: 0, hosts: [] }, pingMs, mbps: undefined, ...speeds };
}

describe("gainText", () => {
  it("compares the winner with the region that answered quickest, rounded down", () => {
    const ranked = [
      result("US - Seattle", 48, { mbps: 297 }),
      result("US - Chicago", 12, { mbps: 219 }),
    ];
    expect(gainText(ranked)).toBe("35% faster than US - Chicago, the quickest to answer.");
  });

  it("says at least when the winner hit its data limit", () => {
    const ranked = [
      result("US - Seattle", 48, { mbps: 300, capped: true }),
      result("US - Chicago", 12, { mbps: 200 }),
    ];
    expect(gainText(ranked)).toMatch(/^At least 50% faster/);
  });

  it("calls speeds within 15% about the same", () => {
    const ranked = [result("Austria", 30, { mbps: 110 }), result("Netherlands", 20, { mbps: 100 })];
    expect(gainText(ranked)).toBe("About the same speed as Netherlands, the quickest to answer.");
  });

  it("explains a winner that isn't the highest number", () => {
    const ranked = [
      result("US - Dallas", 31, { mbps: 241 }),
      result("US - Seattle", 48, { mbps: 260 }),
    ];
    expect(gainText(ranked)).toBe("About as fast as US - Seattle, and quicker to answer.");
  });

  it("gives no percentage when the quickest region only had a short download", () => {
    const top = result("US - Seattle", 48, { mbps: 296, shortMbps: 200 });
    expect(gainText([top, result("US - Chicago", 12, { shortMbps: 120 })])).toBe(
      "US - Chicago answered quicker but downloaded slower.",
    );
    expect(gainText([top, result("US - Chicago", 12, { shortMbps: 190 })])).toBe("");
  });

  it("says nothing it can't back up", () => {
    expect(gainText([])).toBe("");
    expect(gainText([result("US - Chicago", 12)])).toBe("");
    const capped = result("US - Chicago", 12, { mbps: 200, capped: true });
    expect(gainText([result("US - Seattle", 48, { mbps: 300 }), capped])).toBe("");
  });

  it("says when the winner also answered quickest", () => {
    expect(gainText([result("US - Chicago", 12, { mbps: 219 })])).toBe(
      "It was also the quickest to answer.",
    );
  });
});
