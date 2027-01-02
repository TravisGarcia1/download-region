import { scaleTop } from "../../../src/board";
import type { Row, View } from "./view";

// The arrow marks the region this app recommends, which is the current one when a faster region's
// lead is too small to be worth a switch.
export function pick(view: View): number | undefined {
  if (view.activity.kind === "checking") return undefined;
  return view.last?.best ?? view.last?.rows.find((row) => row.full)?.cell;
}

export function shares(rows: readonly Row[], finished: boolean): Map<number, number> {
  const top = Math.max(0, ...rows.map((row) => row.mbps ?? 0));
  const full = finished ? top : scaleTop(top);
  return new Map(rows.map((row) => [row.cell, full === 0 ? 0 : (row.mbps ?? 0) / full]));
}

export const panels = ["offer", "checking", "standing"] as const;
export type Panel = (typeof panels)[number];

export function panel(view: View): Panel {
  if (view.activity.kind === "checking") return "checking";
  const switching = view.activity.kind === "switching";
  const { offer } = view;
  return offer && (switching || !(offer.deferred || offer.small)) ? "offer" : "standing";
}
