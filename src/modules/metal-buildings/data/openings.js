/**
 * openings.js
 *
 * Shared wall-opening parsing used by the 3D preview (BuildingPreviewV2) and
 * the 2D floor-plan drawing (FloorPlanSvg — Top View overlay and the printed
 * Order Form). Kept dependency-light: only the unit-aware dimension parser
 * from metalBuildings.data.
 */

import { parseOpeningDimensions } from "./metalBuildings.data";

// Fallback sizes (ft) so wall openings always render even when the item name
// carries no parseable dimensions (e.g. "Gable Vent"). Dimensionless
// non-openings priced per foot (e.g. "Ridge Vent (per ft)") are explicitly
// skipped in parseOpening.
export const OPENING_DEFAULT_FT = {
  door: { wFt: 3, hFt: 20 / 3 },
  rollup_door: { wFt: 10, hFt: 10 },
  window: { wFt: 3, hFt: 3 },
  frameout: { wFt: 3, hFt: 20 / 3 },
  vent: { wFt: 2, hFt: 2 }, // typical gable vent (24"×24")
};

// Item type: prefer the stored metal_s_door_window_item.item_type; fall back
// to name keywords ("Roll-Up" hyphenated names don't match "rollup").
export function resolveOpeningType(item) {
  const declared = String(item?.item_type ?? "").trim().toLowerCase();
  if (declared) return declared;
  const name = String(item?.name ?? "").toLowerCase();
  if (name.includes("window")) return "window";
  if (name.includes("roll")) return "rollup_door"; // "Roll-Up", "Rollup", "Roll Up"
  if (name.includes("frameout")) return "frameout";
  if (name.includes("vent")) return "vent";
  return "door";
}

// ─── DOOR SWING ─────────────────────────────────────────
// Walk doors (not roll-ups, windows, frameouts or vents) carry a Door Swing
// choice on the placed entry (`swing`). Every door offers Left/Right Inswing;
// a Metal or Steel Door (name contains "metal" or "steel") also offers
// Left/Right Outswing.
export const DOOR_SWINGS = ["Left Inswing", "Right Inswing"];
export const METAL_DOOR_SWINGS = [...DOOR_SWINGS, "Left Outswing", "Right Outswing"];
export const DEFAULT_DOOR_SWING = "Right Inswing";
const SWING_DOOR_TYPES = new Set(["door", "walk_in_door", "walk-in_door"]);

export function doorSwingOptions(item) {
  if (!SWING_DOOR_TYPES.has(resolveOpeningType(item))) return [];
  const name = String(item?.name ?? "");
  // Mobile Home Doors have no swing choice.
  if (/mobile\s*home/i.test(name)) return [];
  return /metal|steel/i.test(name) ? METAL_DOOR_SWINGS : DOOR_SWINGS;
}

// The entry's swing when it is offered for that door; otherwise the default.
// null for items that have no swing (roll-ups, windows, ...).
export function doorSwingOf(item) {
  const opts = doorSwingOptions(item);
  if (!opts.length) return null;
  return opts.includes(item?.swing) ? item.swing : DEFAULT_DOOR_SWING;
}

// ─── ROLL-UP DOOR CORNERS ───────────────────────────────
// Roll-up doors carry a Corners choice on the placed entry (`corners`).
export const ROLLUP_CORNERS = ["Square (Traditional)", "45° (Garage Door)"];
export const DEFAULT_ROLLUP_CORNERS = ROLLUP_CORNERS[0];

// The entry's corners for a roll-up door (default Square); null otherwise.
export function rollupCornersOf(item) {
  if (resolveOpeningType(item) !== "rollup_door") return null;
  return ROLLUP_CORNERS.includes(item?.corners) ? item.corners : DEFAULT_ROLLUP_CORNERS;
}

// ─── ROLL-UP DOOR SEAL + OPENER ─────────────────────────
// Stored on the placed entry as `seal` and `opener` (first = default).
export const ROLLUP_SEALS = ["No Seal", "Header Seal", "Brush Seal"];
export const ROLLUP_OPENERS = ["None", "1 Easy Roller RUD Opener"];

// The entry's seal / opener for a roll-up door (default first); null otherwise.
export function rollupSealOf(item) {
  if (resolveOpeningType(item) !== "rollup_door") return null;
  return ROLLUP_SEALS.includes(item?.seal) ? item.seal : ROLLUP_SEALS[0];
}
// "Other Fees" option that prices the Easy Roller opener (one per roll-up).
export const EASY_OPENER_FEE_NAME = /^\s*easy\s+(?:roller\s+)?(?:rud\s+|door\s+)?opener\s*$/i;
// True when this roll-up entry has the opener picked.
export function hasRollupOpener(item) {
  const opener = rollupOpenerOf(item);
  return !!opener && opener !== ROLLUP_OPENERS[0];
}
export function rollupOpenerOf(item) {
  if (resolveOpeningType(item) !== "rollup_door") return null;
  return ROLLUP_OPENERS.includes(item?.opener) ? item.opener : ROLLUP_OPENERS[0];
}

export function parseOpening(item) {
  const type = resolveOpeningType(item);
  // Unit-aware shared parser: `36" x 80"` → inches, `10' x 11'` → feet,
  // bare `36×80` / `24×36` → inches (see parseOpeningDimensions).
  const dims = parseOpeningDimensions(item?.name);
  if (dims) return { wFt: dims.widthFt, hFt: dims.heightFt, type };
  // Per-foot priced items ("Ridge Vent (per ft)") are not wall openings.
  if (/per\s*(ft|foot|linear)/i.test(String(item?.name ?? ""))) return null;
  const d = OPENING_DEFAULT_FT[type];
  return d ? { wFt: d.wFt, hFt: d.hFt, type } : null;
}