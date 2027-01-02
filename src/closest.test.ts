import { describe, expect, it } from "vitest";
import { closestText } from "./closest";

describe("closestText", () => {
  it("names the closest region first and the next ones to try", () => {
    expect(closestText(["US - Atlanta", "US - Dallas"])).toBe(
      "Start with US - Atlanta, then try US - Dallas.",
    );
    expect(closestText(["US - Minneapolis", "US - Chicago", "US - Dallas"])).toBe(
      "Start with US - Minneapolis, then try US - Chicago or US - Dallas.",
    );
  });

  it("says nothing until a place is chosen", () => {
    expect(closestText([])).toBe("");
  });
});
