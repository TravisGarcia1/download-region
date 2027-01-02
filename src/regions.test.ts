import { expect, it } from "vitest";
import { MAP_POINTS } from "./map";
import { AREAS, REGIONS, regionsByArea } from "./regions";

const sorted = (cells: readonly number[]) => [...cells].sort((a, b) => a - b);

it("puts every region in one area and on the map", () => {
  const cells = sorted(REGIONS.map((r) => r.cell));
  expect(sorted(AREAS.flatMap((a) => a.cells))).toEqual(cells);
  expect(sorted(Object.keys(MAP_POINTS).map(Number))).toEqual(cells);
  expect(regionsByArea().map((r) => r.cell)).toEqual(AREAS.flatMap((a) => a.cells));
});
