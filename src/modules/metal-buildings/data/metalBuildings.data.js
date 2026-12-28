/**
 * Client Helpers — metalBuildings.data.js
 *
 * Pricing logic and lookup helpers.
 * Runs in the browser — NO database calls here.
 */

// ─── LEAN-TO FEATURE RESOLUTION ─────────────────────────────

// Normalize a feature name / render_key for comparison: lowercase, every
// non-alphanumeric run collapsed to a single space, and "leanto" folded to
// "lean to" — so "Attached Lean-To", "attached_lean_to", "Attached Leanto" and
// "attached lean to" all canonicalize identically.
function normalizeFeatureKey(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\bleanto\b/g, "lean to")
    .replace(/\s+/g, " ")
    .trim();
}

// Accepted canonical names for the lean-to pricing feature, most specific first.
const LEANTO_FEATURE_KEYS = ["attached lean to", "attached lean", "lean to"];

/**
 * Resolve the "Attached Lean To" pricing feature — the metal_s_feature whose
 * metal_m_feature_matrix_price rows drive lean-to sizes and base prices.
 * Matches on name or render_key, tolerating spelling variants ("Attached
 * Leanto", "Attached Lean-To", "Attached Lean", "Lean To"); never guesses a
 * non-lean feature. Returns the feature row or null.
 */
export function findLeantoFeature(features) {
  const list = features ?? [];
  for (const key of LEANTO_FEATURE_KEYS) {
    const match =
      list.find((f) => normalizeFeatureKey(f.name) === key) ??
      list.find((f) => normalizeFeatureKey(f.render_key) === key);
    if (match) return match;
  }
  return null;
}

// ─── MATRIX LOOKUP ─────────────────────────────────────────

/**
 * Look up a matrix price filtered by featureId AND styleId.
 * If styleId is provided, only match rows with that style_id.
 * Falls back to style_id=null rows if no style-specific match.
 */
export function lookupMatrixPrice(matrixPrices, featureId, styleId, width, length, height) {
  // Try style-specific first
  let match = matrixPrices.find((m) => {
    if (m.feature_id !== featureId) return false;
    if (m.style_id !== styleId) return false;
    if (m.width !== null && m.width !== width) return false;
    if (m.length !== null && m.length !== length) return false;
    if (m.height !== null && m.height !== height) return false;
    return true;
  });
  if (match) return Number(match.price);

  // Fallback: rows with style_id = null (shared across all styles)
  match = matrixPrices.find((m) => {
    if (m.feature_id !== featureId) return false;
    if (m.style_id !== null) return false;
    if (m.width !== null && m.width !== width) return false;
    if (m.length !== null && m.length !== length) return false;
    if (m.height !== null && m.height !== height) return false;
    return true;
  });
  return match ? Number(match.price) : null;
}

// ─── DIMENSION HELPERS ─────────────────────────────────────

/**
 * Get unique dimension values for a feature + style.
 * Filters by style_id when provided.
 */
export function getUniqueDimensionValues(matrixPrices, featureId, styleId, dimension) {
  const key = dimension.toLowerCase(); // width | length | height
  return [
    ...new Set(
      matrixPrices
        .filter((m) => {
          if (m.feature_id !== featureId) return false;
          if (styleId != null && m.style_id !== null && m.style_id !== styleId) return false;
          return m[key] !== null;
        })
        .map((m) => m[key])
    ),
  ].sort((a, b) => a - b);
}

// Get unique leg-height values. The new leg-height matrix is scoped by length
// range and leg type rather than feature/style, so feature/style params are
// accepted for backward compatibility but ignored.
export function getLegHeightValues(legHeightPrices, featureId, styleId) {
  return [
    ...new Set(
      (legHeightPrices ?? [])
        .filter((p) => p.leg_height != null)
        .map((p) => Number(p.leg_height))
    ),
  ].sort((a, b) => a - b);
}

// ─── STYLE DEFAULTS (metal_s_style.default_* columns) ─────

/**
 * Resolve a style's default dimension (metal_s_style.default_width /
 * default_length / default_height).
 *
 * The metal_s_style default is authoritative: when the column is set it is
 * used even if the pricing matrix does not offer that size yet. Only when the
 * column is empty do we fall back to the first offered value, then the
 * last-resort literal. No dimension is ever hard-coded per style in the views.
 */
export function resolveStyleDefaultDim(dbDefault, values, fallback) {
  const list = Array.isArray(values) ? values : [];
  const def = dbDefault == null || dbDefault === "" ? NaN : Number(dbDefault);
  if (Number.isFinite(def)) return def;
  return list.length > 0 ? list[0] : fallback;
}

/**
 * Merge an extra size value (e.g. metal_s_style.default_width) into an offered
 * size list so the SIZE selectors can always display the applied default.
 * Returns a sorted numeric list.
 */
export function mergeDimValue(values, extra) {
  const list = (Array.isArray(values) ? values : [])
    .map(Number)
    .filter(Number.isFinite);
  const num = extra == null || extra === "" ? NaN : Number(extra);
  if (Number.isFinite(num) && !list.includes(num)) list.push(num);
  return list.sort((a, b) => a - b);
}

// Normalize an overhang label / metal_s_style.default_roof_overhang value to
// a comparable size key. Quote-style marks are equivalent and stripped:
// `6"` ≡ `6'` ≡ `6` → 6; non-numeric labels compare as lowercased text.
function normalizeOverhangSize(name) {
  if (name == null) return null;
  const cleaned = String(name).trim().replace(/['"″′”’]/g, "").trim();
  if (cleaned === "") return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : cleaned.toLowerCase();
}

/**
 * Match metal_s_style.default_roof_overhang (e.g. "6", "0") against roof
 * overhang option labels (e.g. `6"`, `0"`). Returns the matching label or
 * null when nothing matches.
 */
export function matchOverhangOption(optionNames, dbDefaultOverhang) {
  const want = normalizeOverhangSize(dbDefaultOverhang);
  if (want == null) return null;
  return (optionNames ?? []).find((n) => normalizeOverhangSize(n) === want) ?? null;
}

/**
 * Build the default roof-overhang add-on line for a style from
 * metal_s_style.default_roof_overhang. Returns the add-on item shape used by
 * the configurators ({ featureId, featureName, description, price }) or null
 * when the feature or a matching option is missing.
 */
export function buildDefaultRoofOverhangAddOn(features, options, style) {
  const feat = (features ?? []).find((f) => f.render_key === "roof_overhang");
  if (!feat) return null;
  const candidates = (options ?? []).filter(
    (o) => o.feature_id === feat.feature_id && o.is_active !== false
  );
  const label = matchOverhangOption(candidates.map((o) => o.name), style?.default_roof_overhang);
  if (!label) return null;
  const opt = candidates.find((o) => o.name === label);
  if (!opt) return null;
  return {
    featureId: feat.feature_id,
    featureName: feat.name,
    description: opt.name,
    price: Number(opt.price),
  };
}

// Look up the leg-height price for the current building length.
// Matches by length range (min_length/max_length), leg height, and optionally leg type.
// When overlapping ranges match, the narrowest range wins (then the lowest
// leg_type_id / leg_matrix_id) so resolution is deterministic and mirrors the
// server-side lookup.
export function lookupLegHeightPrice(legHeightPrices, matrixPrices, featureId, styleId, width, length, height, legTypeId) {
  if (height == null) return 0;
  const len = Number(length);
  const h = Number(height);
  const rangeSize = (p) => {
    const min = p.min_length != null ? Number(p.min_length) : Number.NEGATIVE_INFINITY;
    const max = p.max_length != null ? Number(p.max_length) : Number.POSITIVE_INFINITY;
    return max - min;
  };
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const matches = (legHeightPrices ?? []).filter((p) => {
    if (Number(p.leg_height) !== h) return false;
    if (legTypeId != null && Number(p.leg_type_id) !== Number(legTypeId)) return false;
    const min = p.min_length != null ? Number(p.min_length) : null;
    const max = p.max_length != null ? Number(p.max_length) : null;
    if (min != null && len < min) return false;
    if (max != null && len > max) return false;
    return true;
  });
  if (matches.length === 0) return 0;
  matches.sort((a, b) =>
    cmp(rangeSize(a), rangeSize(b)) ||
    cmp(Number(a.leg_type_id ?? 0), Number(b.leg_type_id ?? 0)) ||
    cmp(Number(a.leg_matrix_id ?? 0), Number(b.leg_matrix_id ?? 0))
  );
  return Number(matches[0].price ?? 0);
}

// ─── OPTION DIMENSION LOOKUP ───────────────────────────────

/**
 * Look up a feature option by building dimensions (featureId, width, length).
 * Matches rows whose [min_width, max_width] and [min_length, max_length] ranges
 * contain the building's width/length. Null bounds = unbounded.
 * Returns the first matching row (ordered by sort_order) or null.
 */
export function lookupOptionByDimensions(options, featureId, width, length) {
  const w = Number(width);
  const l = Number(length);
  const candidates = (options ?? [])
    .filter((o) => o.feature_id === featureId && o.is_active !== false)
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  return candidates.find((o) => {
    const minW = o.min_width != null ? Number(o.min_width) : null;
    const maxW = o.max_width != null ? Number(o.max_width) : null;
    const minL = o.min_length != null ? Number(o.min_length) : null;
    const maxL = o.max_length != null ? Number(o.max_length) : null;
    if (minW != null && w < minW) return false;
    if (maxW != null && w > maxW) return false;
    if (minL != null && l < minL) return false;
    if (maxL != null && l > maxL) return false;
    return true;
  }) ?? null;
}

// ─── OPENING DIMENSIONS ────────────────────────────────────

/**
 * Parse WxH opening dimensions from a door/window item name. Handles the
 * live naming formats:
 *   `10' x 11' Roll-Up Door`      → foot marks  → 10ft × 11ft
 *   `36" x 80" Mobile Home Door`  → inch marks  → 3ft × 6.67ft
 *   `36×80 Walk-in Door`, `24×36 Single Window`, `8×8 Rollup Door` (bare) →
 *   inches when the height reads like inches (>= 20), feet otherwise.
 * Returns { widthFt, heightFt } or null when no dimensions are present.
 */
export function parseOpeningDimensions(name) {
  const s = String(name ?? "");
  const ft = /(\d+(?:\.\d+)?)\s*['′’]\s*[×xX]\s*(\d+(?:\.\d+)?)\s*['′’]/.exec(s);
  if (ft) return { widthFt: Number(ft[1]), heightFt: Number(ft[2]) };
  const inch = /(\d+(?:\.\d+)?)\s*["″”]\s*[×xX]\s*(\d+(?:\.\d+)?)\s*["″”]/.exec(s);
  if (inch) return { widthFt: Number(inch[1]) / 12, heightFt: Number(inch[2]) / 12 };
  // Letter-suffixed sizes ("24W x 36H Single Pane…", "36W x 80H Door"): the W/H
  // markers break the bare pattern below, so allow them explicitly. Same unit
  // heuristic as bare (inches when the height reads like inches).
  const tagged = /(\d+(?:\.\d+)?)\s*[wW]?\s*[×xX]\s*(\d+(?:\.\d+)?)\s*[hH]?/.exec(s);
  const bare = tagged ?? /(\d+(?:\.\d+)?)\s*[×xX]\s*(\d+(?:\.\d+)?)/.exec(s);
  if (!bare) return null;
  let w = Number(bare[1]);
  let h = Number(bare[2]);
  // Heuristic: if height >= 20, assume inches (walk-in doors are "36×80" =
  // 36"×80"). If both < 20, assume feet (rollup doors are "8×8" = 8ft×8ft).
  if (h >= 20) { w /= 12; h /= 12; }
  return { widthFt: w, heightFt: h };
}

// ─── CUSTOM FRAMEOUT PRICE ─────────────────────────────────
/**
 * Price of a custom frameout, or null when no row matches.
 * Row name = building width range ("12-30"); wall_location = "side" / "end"
 * (empty = any wall); width and height ranges = the frameout's size in feet.
 * A row for the delivery region wins over a row for all regions.
 */
/**
 * Roll-up door seal price from the "Door Seal" feature options (Materials):
 * rows named like the seal ("Header Seal", "Brush Seal") with a Width and,
 * for some, a Height. A dimension with one value means "doors up to that
 * size" — the smallest row that fits the door wins (a 7' door takes the 8'
 * Header Seal); a min–max range must contain the door size; no value = any.
 * Region rule: a row mapped to the region wins, then unrestricted rows.
 * Returns the price, or null when no row fits.
 */
export function lookupRollupSealPrice({ options = [], featureId, sealName, widthFt, heightFt, regionId }) {
  const want = String(sealName ?? "").trim().toLowerCase();
  const num = (v) => (v === null || v === undefined || v === "" ? null : Number(v));
  const fits = (v, min, max) => {
    const lo = num(min), hi = num(max);
    if (lo == null && hi == null) return true;
    if (lo != null && hi != null) return v >= lo && v <= hi;
    return v <= (lo ?? hi) + 1e-6;
  };
  const sizeOf = (min, max) => num(max) ?? num(min) ?? Infinity;
  const matches = (options ?? [])
    .filter((o) => o.feature_id === featureId && o.is_active !== false && String(o.name ?? "").trim().toLowerCase() === want)
    .filter((o) => fits(widthFt, o.min_width, o.max_width) && fits(heightFt, o.min_height, o.max_height))
    .sort((a, b) => sizeOf(a.min_width, a.max_width) - sizeOf(b.min_width, b.max_width)
      || sizeOf(a.min_height, a.max_height) - sizeOf(b.min_height, b.max_height));
  const regionsOf = (r) => (r.metal_m_region_feature_option ?? []).map((m) => String(m.region_id));
  const row = matches.find((r) => regionsOf(r).includes(String(regionId)))
    ?? matches.find((r) => regionsOf(r).length === 0);
  return row ? Number(row.price) || 0 : null;
}

/**
 * Sidewall Header Bar price from the "Sidewall Header Bar" feature options.
 * Row name = what it applies to ("Door or Window", "Roll-up Door", "Frameout"),
 * with an optional building width range ("Roll-up Door 0-30"). Max Width = the
 * widest opening the row covers, in feet (empty = any); the smallest row that
 * fits wins. A row mapped to the region wins, then rows for all regions.
 * Returns the price, or null when no row fits.
 */
const HEADER_BAR_ROW_NAMES = {
  door: /^door\s*(?:or|\/|&)\s*window\b/i,
  "walk_in_door": /^door\s*(?:or|\/|&)\s*window\b/i,
  "walk-in_door": /^door\s*(?:or|\/|&)\s*window\b/i,
  window: /^door\s*(?:or|\/|&)\s*window\b/i,
  rollup_door: /^roll[\s-]?up\b/i,
  frameout: /^frame[\s-]?out\b/i,
  frame_out: /^frame[\s-]?out\b/i,
};
export function lookupHeaderBarPrice({ options = [], featureId, itemType, buildingWidth, openingWidth, regionId }) {
  const nameRe = HEADER_BAR_ROW_NAMES[itemType];
  if (!nameRe || featureId == null) return null;
  const maxOf = (o) => (o.max_width == null || o.max_width === "" ? Infinity : Number(o.max_width));
  const matches = (options ?? [])
    .filter((o) => {
      const name = String(o.name ?? "").trim();
      if (o.feature_id !== featureId || o.is_active === false || !nameRe.test(name)) return false;
      const range = /(\d+)\s*[-–]\s*(\d+)/.exec(name);
      return (!range || (buildingWidth >= Number(range[1]) && buildingWidth <= Number(range[2])))
        && openingWidth <= maxOf(o) + 1e-6;
    })
    .sort((a, b) => (maxOf(a) === maxOf(b) ? 0 : maxOf(a) - maxOf(b)));
  const regionsOf = (r) => (r.metal_m_region_feature_option ?? []).map((m) => String(m.region_id));
  const row = matches.find((r) => regionsOf(r).includes(String(regionId)))
    ?? matches.find((r) => regionsOf(r).length === 0);
  return row ? Number(row.price) || 0 : null;
}

export function lookupCustomFrameoutPrice({ rows = [], regionId, buildingWidth, isEndWall, width, height }) {
  // A range with only one value set means exactly that value.
  const inRange = (v, min, max) =>
    (min == null && max == null) || (v >= Number(min ?? max) && v <= Number(max ?? min));
  const matches = rows.filter((r) => {
    const tag = /(\d+)\s*[-–]\s*(\d+)/.exec(String(r.name ?? ""));
    const wall = String(r.wall_location ?? "").trim().toLowerCase();
    return tag
      && inRange(buildingWidth, tag[1], tag[2])
      && (!wall || wall.startsWith(isEndWall ? "end" : "side"))
      && inRange(width, r.min_width, r.max_width)
      && inRange(height, r.min_height, r.max_height);
  });
  const regionsOf = (r) => (r.metal_m_region_feature_option ?? []).map((m) => m.region_id);
  const row = matches.find((r) => regionsOf(r).includes(regionId))
    ?? matches.find((r) => regionsOf(r).length === 0);
  return row ? Number(row.price) : null;
}

// ─── REGION / STATE PRICING ────────────────────────────────

/**
 * Apply region multiplier to a price.
 */
export function applyRegionMultiplier(price, region) {
  if (!region || !region.multiplier) return price;
  return price * Number(region.multiplier);
}

// ─── PANEL PRICING ─────────────────────────────────────────

/**
 * Calculate price for a single wall option.
 * End walls multiply price_per_foot × building width.
 * Sidewalls multiply price_per_foot × building length.
 */
export function calcPanelOptionPrice(option, buildingWidth, buildingLength) {
  const ppf = Number(option.price_per_foot);
  if (ppf === 0) return 0;
  const dimension = option.location_type === "end" ? buildingWidth : buildingLength;
  return ppf * (dimension || 0);
}

/**
 * Calculate total panel cost for all wall selections.
 * wallSelections: { [location_id]: option_id }
 */
export function calcTotalPanelPrice(wallSelections, panelLocations, panelOptions, buildingWidth, buildingLength) {
  let total = 0;
  for (const loc of panelLocations) {
    const selectedOptId = wallSelections[loc.location_id];
    if (!selectedOptId) continue;
    const opt = panelOptions.find((o) => o.option_id === selectedOptId);
    if (!opt) continue;
    total += calcPanelOptionPrice(opt, buildingWidth, buildingLength);
  }
  return total;
}

// ─── CUSTOM WALL PANEL PRICING (metal_m_panel_pricing) ─────
//
// "Custom" per-wall panels are sourced from metal_m_panel_pricing rows whose
// panel type (metal_s_panel_type.panel_name) marks them as Custom. Each row is
// priced FLAT from its `price` column (unlike metal_s_panel_option which uses
// price_per_foot × dimension). The selected value stored per wall is the row's
// panel_pricing_id.

/**
 * True when a metal_s_panel_type row represents a "Custom" wall panel.
 */
export function isCustomPanelType(panelType) {
  return String(panelType?.panel_name ?? "").toLowerCase().includes("custom");
}

// Price rows of the Panel pricing page ("3' Panel Horizontal Price (0-40 ft)").
// They hold prices only and are not a panel to pick for a wall.
function isPanelPriceRow(row) {
  return /^\s*\d[\d\s./]*['’′]?\s*panel\b.*\bprice\b/i.test(String(row?.option_name ?? ""));
}

/**
 * Options for one wall's "Custom" combo box.
 *
 * Returns metal_m_panel_pricing rows whose panel type is Custom and matches the
 * wall's location_type (side/end). When a panel type has no location_type it is
 * treated as applying to every wall. Each row is enriched with a display `label`
 * (its option_name). The combo's value should be `panel_pricing_id`.
 *
 * NOTE: intentionally filtered only by "panel type is Custom" + the wall's
 * location_type (not by feature_id) — metal_m_panel_pricing rows may be linked to
 * either the PANEL feature or the "Base Structure Wall" feature. Custom walls are
 * an explicit user choice and price straight from the row's `price`.
 */
export function getCustomWallOptions({ panelPricing = [], panelTypes = [], locationType }) {
  const typeById = new Map((panelTypes ?? []).map((t) => [t.panel_type_id, t]));
  const locType = String(locationType ?? "").toLowerCase();
  return (panelPricing ?? [])
    .filter((row) => {
      const type = typeById.get(row.panel_type_id);
      if (!type || !isCustomPanelType(type)) return false;
      if (isPanelPriceRow(row)) return false;
      const typeLoc = String(type.location_type ?? "").toLowerCase();
      if (typeLoc && locType && typeLoc !== locType) return false;
      // Generated Top panels are for side walls only.
      if (row.sideOnly && locType !== "side") return false;
      // Generated Extended Gable panels are for end walls only.
      if (row.endOnly && locType !== "end") return false;
      return true;
    })
    .map((row) => ({ ...row, label: row.option_name ?? `Panel ${row.panel_pricing_id}` }));
}

/**
 * Find a metal_m_panel_pricing row by its primary key (a wall's selection).
 */
export function findCustomWallRow(panelPricing, panelPricingId) {
  if (!panelPricingId) return null;
  return (panelPricing ?? []).find((r) => r.panel_pricing_id === panelPricingId) ?? null;
}

// Custom rows with the same panel type, name and siding are one panel priced
// for different sizes and regions.
function customPanelKey(row) {
  return [row?.panel_type_id, normName(row?.option_name), deriveCustomSidingStyle(row) ?? ""].join("|");
}

/**
 * The price row of a selected Custom panel for one wall. `span` is the wall's
 * own length (side wall: building length; end wall: building width).
 * Blank width/height match any size. Rows mapped to the region win over rows
 * without a region; rows mapped only to other regions are skipped.
 * Returns the selected row with price = null when no price fits.
 */
export function resolveCustomWallRow({ panelPricing = [], panelPriceRegions = {}, regionId = null, panelPricingId, span, height, topPriceOf = null }) {
  const selected = (panelPricing ?? []).find((r) => String(r.panel_pricing_id) === String(panelPricingId));
  if (!selected) return null;
  const key = customPanelKey(selected);
  const fits = panelPricing.filter((row) => {
    if (customPanelKey(row) !== key) return false;
    const minW = row.width != null ? Number(row.width) : null;
    const maxW = row.max_width != null ? Number(row.max_width) : minW;
    if (minW != null && Number(span) < minW) return false;
    if (maxW != null && Number(span) > maxW) return false;
    return row.height == null || Number(row.height) === Number(height);
  });
  const regionsOf = (row) => panelPriceRegions?.[String(row.panel_pricing_id)] ?? [];
  const mapped = regionId == null ? [] : fits.filter((row) => regionsOf(row).some((id) => Number(id) === Number(regionId)));
  const pool = mapped.length > 0 ? mapped : fits.filter((row) => regionsOf(row).length === 0);
  // Exact height first, then a row with a width over a blank one.
  const score = (row) => (row.height != null ? 2 : 0) + (row.width != null || row.max_width != null ? 1 : 0);
  const best = [...pool].sort((a, b) => score(b) - score(a))[0];
  const row = best ?? { ...selected, price: null };
  // Every Top panel (sides) and Extended Gable (ends) uses the Fully Enclosed
  // wall price at the panel's height; other panels without their own price
  // (Fully Enclosed) use it at the building height.
  const isPartial = customTopPanelFt(row) != null || customExtGableFt(row) != null;
  if (!topPriceOf || (!isPartial && row.price != null)) return row;
  // topPriceOf returns a price, or { price, siding_style } when the price is
  // for one siding style (small Extended Gable panels).
  const priced = topPriceOf(row);
  return priced != null && typeof priced === "object" ? { ...row, ...priced } : { ...row, price: priced };
}

/**
 * Dropdown choices of one wall: one entry per Custom panel (not per price row).
 * Panels mapped only to other regions are hidden unless already selected.
 */
export function getCustomWallChoices({ panelPricing = [], panelTypes = [], panelPriceRegions = {}, regionId = null, locationType, span, height, selectedId = null, maxTopFt = null, topPriceOf = null }) {
  const groups = new Map();
  for (const row of getCustomWallOptions({ panelPricing, panelTypes, locationType })) {
    const key = customPanelKey(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const inRegion = (row) => {
    const ids = panelPriceRegions?.[String(row.panel_pricing_id)] ?? [];
    return ids.length === 0 || (regionId != null && ids.some((id) => Number(id) === Number(regionId)));
  };
  const isSelected = (r) => String(r.panel_pricing_id) === String(selectedId);
  let visible = [...groups.values()].filter((rows) => rows.some(inRegion) || rows.some(isSelected));
  // maxTopFt set: partial panels up to that size ("Top - N'" on side walls,
  // "Extended Gable End - N'" on end walls), listed smallest to largest after
  // Fully Enclosed and the other panels.
  if (maxTopFt != null) {
    const isEnd = String(locationType ?? "").toLowerCase() === "end";
    const ft = (rows) => customPartialFt(rows[0], locationType) ?? 0;
    // Gable panels belong on the ends and Top panels on the sides; one already
    // picked stays visible.
    const isWrongWall = (rows) => (isEnd
      ? customTopPanelFt(rows[0]) != null
      : String(deriveCustomRenderType(rows[0])).includes("gable"));
    const rank = (rows) => (isFullyEnclosedRow(rows[0]) ? -1 : ft(rows));
    visible = visible
      .filter((rows) => ft(rows) <= maxTopFt && (!isWrongWall(rows) || rows.some(isSelected)))
      .sort((a, b) => rank(a) - rank(b));
  }
  return visible.map((rows) => {
    // The selected row keeps its own id so the dropdown can show it.
    const row = rows.find(isSelected) ?? rows[0];
    const siding = deriveCustomSidingStyle(row);
    const sameName = visible.filter((other) => normName(other[0].option_name) === normName(row.option_name)).length > 1;
    const resolved = resolveCustomWallRow({ panelPricing, panelPriceRegions, regionId, panelPricingId: row.panel_pricing_id, span, height, topPriceOf });
    const sidingText = sameName && siding ? ` (${siding.charAt(0).toUpperCase()}${siding.slice(1)})` : "";
    return { ...row, label: `${row.label}${sidingText}${resolved?.price == null ? " - price not set" : ""}` };
  });
}

// Parse a feet token used in custom panel names ("3", "1 1/2", "1/2", "1.5")
// into decimal feet ("1 1/2" → 1.5). Returns null when unparseable.
function parseFeetToken(token) {
  const s = String(token ?? "").trim();
  const mixed = s.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)$/);
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  const frac = s.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (frac) return Number(frac[1]) / Number(frac[2]);
  const dec = Number(s);
  return Number.isFinite(dec) ? dec : null;
}

/**
 * 3D render type for a selected custom wall row. metal_m_panel_pricing has no
 * render_type column, so derive it from option_name, matching the render_type
 * vocabulary of metal_s_panel_option:
 *   "Extended Gable End - 3' Panel"    → "ext_gable_3"  (gable + 3' strip)
 *   "Gable End"                        → "gable"
 *   "Top - 1 1/2' Panel"               → "top_1.5"
 *   "Open"                             → false         (no panel)
 *   "Fully Enclosed" / anything else   → "enclosed"
 * A leading siding-style prefix ("Horizontal"/"Vertical") is ignored — it only
 * describes panel orientation — and mixed-number heights ("1 1/2") parse to
 * decimals ("1.5"). Returns false for open rows so the wall renders frame-only.
 */
export function deriveCustomRenderType(row) {
  const raw = String(row?.option_name ?? "").toLowerCase();
  const name = raw.replace(/^(horizontal|vertical)\s+/, "");

  if (/\bopen\b/.test(name)) return false;

  // First feet token in the name ("3'", "1 1/2'", "1/2'", "1.5'").
  const heightMatch = name.match(/(\d+\s+\d+\s*\/\s*\d+|\d+\s*\/\s*\d+|\d+(?:\.\d+)?)/);
  const heightFt = heightMatch ? parseFeetToken(heightMatch[1]) : null;

  // Extended gable ("Extended Gable End - 3' Panel") = gable triangle plus a
  // panel strip of that height below the eave ("ext_gable_N"). Must be matched
  // before the generic "gable" check so it isn't collapsed to plain "gable".
  if (name.includes("extended") && /\bgable\b/.test(name)) {
    return heightFt != null ? `ext_gable_${heightFt}` : "gable";
  }
  if (/\bgable\b/.test(name)) return "gable";

  // Partial top panel ("Top - 3' Panel") = "top_N".
  if (/\btop\b/.test(name)) {
    // "Top - 1/2 Panel" (no foot mark) = half a panel, not half a foot.
    if (/^\D*1\s*\/\s*2\s*panel/.test(name)) return `top_${HALF_PANEL_FT}`;
    return heightFt != null ? `top_${heightFt}` : "enclosed";
  }
  return "enclosed";
}

// Feet of a partial top panel ("Top - 3' Panel" → 3); null for other panels.
function customTopPanelFt(row) {
  const type = deriveCustomRenderType(row);
  return typeof type === "string" && type.startsWith("top_") ? Number(type.slice(4)) : null;
}

// Feet below the eave of an extended gable ("Extended Gable End - 3' Panel"
// → 3); null for other panels.
function customExtGableFt(row) {
  const type = deriveCustomRenderType(row);
  return typeof type === "string" && type.startsWith("ext_gable_") ? Number(type.slice(10)) : null;
}

// The partial panel size that applies to a wall: Extended Gable on the ends,
// Top panel on the sides.
function customPartialFt(row, locationType) {
  return String(locationType ?? "").toLowerCase() === "end" ? customExtGableFt(row) : customTopPanelFt(row);
}

// A "1/2 Panel" is half of a 3' panel.
const HALF_PANEL_FT = 1.5;
// Generated Top panel sizes: 1/2 panel, then 3' and up (no 1' or 2').
const TOP_PANEL_SIZES_FT = [HALF_PANEL_FT, ...Array.from({ length: 28 }, (_, i) => i + 3)];

const isFullyEnclosedRow = (row) => String(row?.option_name ?? "").toLowerCase().includes("closed");

/**
 * panelPricing plus generated rows for the side and end walls: "Fully
 * Enclosed", and one partial panel for every TOP_PANEL_SIZES_FT size
 * ("Top - N' Panel" on sides, "Extended Gable End - N' Panel" on ends), when
 * the table does not offer them in this region. Partial panels get one per
 * siding style the existing ones use. Generated rows have a negative
 * panel_pricing_id and no price of their own (see lookupTopPanelPrice). A real
 * row for that size replaces the generated one.
 */
export function withGeneratedTopPanels({ panelPricing = [], panelTypes = [], panelPriceRegions = {}, regionId = null }) {
  const query = { panelPricing: panelPricing ?? [], panelTypes, panelPriceRegions, regionId };
  return [
    ...query.panelPricing,
    ...generatedPartialPanels({ ...query, locationType: "side" }),
    ...generatedPartialPanels({ ...query, locationType: "end" }),
  ];
}

function generatedPartialPanels({ panelPricing, panelTypes, panelPriceRegions, regionId, locationType }) {
  const isEnd = locationType === "end";
  const wallOnly = isEnd ? { endOnly: true } : { sideOnly: true };
  const nameOf = (ft) => {
    if (isEnd) return `Extended Gable End - ${ft === HALF_PANEL_FT ? "1 1/2" : ft}' Panel`;
    return ft === HALF_PANEL_FT ? "Top - 1/2 Panel" : `Top - ${ft}' Panel`;
  };
  // The Custom panel type for this wall; one without a location_type is
  // shared by all walls and works too.
  const customTypes = (panelTypes ?? []).filter(isCustomPanelType);
  const locationOf = (t) => String(t.location_type ?? "").toLowerCase();
  const type = customTypes.find((t) => locationOf(t) === locationType) ?? customTypes.find((t) => locationOf(t) === "");
  if (!type) return [];
  const tops = getCustomWallOptions({ panelPricing, panelTypes, locationType }).filter((r) => customPartialFt(r, locationType) != null);
  const inRegion = (row) => {
    const ids = panelPriceRegions?.[String(row.panel_pricing_id)] ?? [];
    return ids.length === 0 || (regionId != null && ids.some((id) => Number(id) === Number(regionId)));
  };
  const sidings = [...new Set(tops.map(deriveCustomSidingStyle))];
  if (sidings.length === 0) sidings.push(null);
  const code = { horizontal: 1, vertical: 2 };
  const generated = [];
  // No siding style: the wall follows the Siding Panel setting.
  if (!getCustomWallOptions({ panelPricing, panelTypes, locationType }).some((r) => isFullyEnclosedRow(r) && inRegion(r))) {
    generated.push({
      panel_pricing_id: isEnd ? -9001 : -9000,
      panel_type_id: type.panel_type_id,
      feature_id: null,
      option_name: "Fully Enclosed",
      ...wallOnly,
      siding_style: null,
      width: null,
      max_width: null,
      height: null,
      price: null,
    });
  }
  for (const siding of sidings) {
    const same = tops.filter((r) => deriveCustomSidingStyle(r) === siding);
    const offered = new Set(same.filter(inRegion).map((r) => customPartialFt(r, locationType)));
    for (const ft of TOP_PANEL_SIZES_FT) {
      if (offered.has(ft)) continue;
      generated.push({
        panel_pricing_id: -((isEnd ? 10000 : 0) + ft * 10 + (code[siding] ?? 0)),
        panel_type_id: same[0]?.panel_type_id ?? type.panel_type_id,
        feature_id: same[0]?.feature_id ?? null,
        option_name: nameOf(ft),
        ...wallOnly,
        siding_style: siding ? siding.charAt(0).toUpperCase() + siding.slice(1) : null,
        width: null,
        max_width: null,
        height: null,
        price: null,
      });
    }
  }
  return generated;
}

/**
 * Price of a Custom panel, looked up exactly like a Fully Enclosed wall in
 * Enclosed mode (panel type "Fully Enclosed" for this locationType, span within
 * Width–Max Width, exact height, region rule). Span: building length for side
 * walls, building width for end walls.
 * The height looked up: N of "Top - N'" (sides) or "Extended Gable End - N'"
 * (ends; the enclosed end price includes the gable); "Fully Enclosed" = the
 * building height. Panels of 5' and below cost half of the enclosed
 * wall price at twice their height (Top - 5' = 10' wall ÷ 2, Top - 4' = 8' wall
 * ÷ 2, Top - 3' = 6' wall ÷ 2); the 1/2 panel costs the same as Top - 3'.
 * null when no row matches.
 */
const SMALL_TOP_PANEL_MAX_FT = 5;

// Partial panels up to this size use the 3' panel rows of the Panel pricing
// page instead.
const PANEL_TABLE_FT = 3;

// True for a 3' panel price row of this wall: "... Extended Gable End - 3'
// Panel" on the ends, "3' Panel ... Price" on the sides.
function isPanelTableRow(row, locationType) {
  if (locationType === "end") return customExtGableFt(row) === PANEL_TABLE_FT;
  return isPanelPriceRow(row) && parseFloat(row.option_name) === PANEL_TABLE_FT;
}

/**
 * Small partial panel price from the 3' panel rows of metal_m_panel_pricing:
 * wall span (sides: building length, ends: building width) within Width–Max
 * Width, region rows first, then rows without a region. The building's siding
 * style wins; when it has no row for this span, the other style's row is used.
 * The 3' panel costs the row's price, the 1/2 panel half of it.
 * Returns { price, siding_style }, or null when no row fits.
 */
function lookupPanelTablePrice({ ft, locationType, panelPricing, panelTypes, panelPriceRegions, regionId, span, sidingStyle }) {
  const typeById = new Map((panelTypes ?? []).map((t) => [Number(t.panel_type_id), t]));
  const regionsOf = (r) => panelPriceRegions?.[String(r.panel_pricing_id)] ?? [];
  const fits = (panelPricing ?? []).filter((r) => {
    if (r.price == null || !isPanelTableRow(r, locationType)) return false;
    const location = String(r.panel_location_type || typeById.get(Number(r.panel_type_id))?.location_type || "").toLowerCase();
    if (location && location !== locationType) return false;
    const minW = r.width != null ? Number(r.width) : null;
    const maxW = r.max_width != null ? Number(r.max_width) : minW;
    return (minW == null || Number(span) >= minW) && (maxW == null || Number(span) <= maxW);
  });
  const inRegion = fits.filter((r) => regionId != null && regionsOf(r).some((id) => Number(id) === Number(regionId)));
  const everywhere = fits.filter((r) => regionsOf(r).length === 0);
  const want = String(sidingStyle ?? "").toLowerCase();
  const isWanted = (r) => deriveCustomSidingStyle(r) === want;
  const best = inRegion.find(isWanted) ?? everywhere.find(isWanted) ?? inRegion[0] ?? everywhere[0];
  if (!best) return null;
  const siding = deriveCustomSidingStyle(best);
  return {
    price: ft < PANEL_TABLE_FT ? round2(Number(best.price) / 2) : Number(best.price),
    siding_style: siding ? siding.charAt(0).toUpperCase() + siding.slice(1) : null,
  };
}

export function lookupTopPanelPrice({ row, panelPricing, panelTypes, panelPriceRegions, featureId, regionId, locationType = "side", span, height = null, sidingStyle = "horizontal" }) {
  const topFt = customPartialFt(row, locationType);
  // Top panel or Extended Gable of 3' and below: the Panel page price. Sizes
  // the page does not have keep the enclosed wall price below.
  if (topFt != null && topFt <= PANEL_TABLE_FT) {
    const tablePrice = lookupPanelTablePrice({
      ft: topFt, locationType, panelPricing, panelTypes, panelPriceRegions, regionId, span,
      sidingStyle: deriveCustomSidingStyle(row) ?? sidingStyle,
    });
    if (tablePrice) return tablePrice;
  }
  const ft = topFt ?? (isFullyEnclosedRow(row) ? Number(height) : null);
  // Not a panel of this wall (a Top panel on an end): keep the row's own price.
  if (ft == null) return row?.price ?? null;
  if (!(ft > 0) || featureId == null) return null;
  const lookup = (h) => lookupWallPanelPrice({ panelPricing, panelTypes, panelPriceRegions, featureId, regionId, locationType, keyword: "closed", width: span, height: h });
  if (topFt != null && topFt <= SMALL_TOP_PANEL_MAX_FT) {
    const base = lookup(Math.max(topFt, 3) * 2);
    return base ? round2(base / 2) : null;
  }
  return lookup(ft) || null;
}

/**
 * Walls whose selected Top panel (sides) or Extended Gable (ends) is taller
 * than allowed (the building was made shorter) use the largest size that fits,
 * same siding.
 * maxTopFtOf(location) → largest size in feet, or null for no limit.
 */
export function limitTopPanelSelections({ selections = {}, panelLocations = [], panelPricing = [], panelPriceRegions = {}, regionId = null, maxTopFtOf }) {
  let result = selections;
  for (const loc of panelLocations) {
    const max = maxTopFtOf(loc);
    const row = findCustomWallRow(panelPricing, selections[loc.location_id]);
    const ftOf = (r) => customPartialFt(r, loc.location_type);
    if (max == null || !row || !(ftOf(row) > max)) continue;
    const siding = deriveCustomSidingStyle(row);
    const best = panelPricing
      .filter((r) => r.panel_type_id === row.panel_type_id && deriveCustomSidingStyle(r) === siding)
      .filter((r) => ftOf(r) != null && ftOf(r) <= max)
      .filter((r) => {
        const ids = panelPriceRegions?.[String(r.panel_pricing_id)] ?? [];
        return ids.length === 0 || (regionId != null && ids.some((id) => Number(id) === Number(regionId)));
      })
      .sort((a, b) => ftOf(b) - ftOf(a))[0];
    result = { ...result, [loc.location_id]: best ? best.panel_pricing_id : "" };
  }
  return result;
}

/**
 * Siding seam direction for a selected custom wall row, overriding the global
 * Siding Panel setting per wall. Prefers the row's `siding_style` column
 * (metal_m_panel_pricing), falling back to the "Horizontal"/"Vertical" prefix
 * of option_name. Returns "horizontal" | "vertical" | null (null = keep the
 * global setting).
 */
export function deriveCustomSidingStyle(row) {
  const style = String(row?.siding_style ?? "").trim().toLowerCase();
  if (style.includes("horizontal")) return "horizontal";
  if (style.includes("vertical")) return "vertical";
  const name = String(row?.option_name ?? "").trim().toLowerCase();
  if (/^(horizontal|vertical)\b/.test(name)) {
    return name.startsWith("horizontal") ? "horizontal" : "vertical";
  }
  return null;
}

/**
 * Resolve a style's default walls ({ front: "gable", left: "top_3", ... }) to
 * Custom wall selections ({ [location_id]: panel_pricing_id }). Horizontal
 * siding is preferred. A wall without a matching row stays open.
 */
export function resolveDefaultWallSelections({ walls = {}, panelLocations = [], panelPricing = [], panelTypes = [] }) {
  const result = {};
  for (const loc of panelLocations) {
    const name = String(loc.name ?? "").toLowerCase();
    const wallKey = ["front", "back", "left", "right"].find((k) => name.includes(k));
    const target = wallKey ? walls[wallKey] : null;
    if (!target) continue;
    const rows = getCustomWallOptions({ panelPricing, panelTypes, locationType: loc.location_type })
      .filter((row) => deriveCustomRenderType(row) === target);
    const row = rows.find((r) => deriveCustomSidingStyle(r) === "horizontal") ?? rows[0];
    if (row) result[loc.location_id] = row.panel_pricing_id;
  }
  return result;
}

// ─── LEAN-TO CUSTOM WALLS ───────────────────────────────────
// Lean-to "Customize by Wall" can pick a metal_m_panel_pricing Custom row per
// wall (same rows as the center section). Stored on the lean-to as
// customWalls: { [wallKey]: panel_pricing_id }; priced by the lean-to's size and region
// only while the lean-to's wall mode is "custom".

/** Building-relative name of a lean-to wall (matches the configurator UI). */
export function leantoWallLabel(sideKey, wallKey) {
  const isSide = sideKey === "left" || sideKey === "right";
  if (isSide) {
    if (wallKey === "outer") return `${sideKey === "left" ? "Left" : "Right"} Side Wall`;
    return wallKey === "left_end" ? "Front End" : "Back End";
  }
  if (wallKey === "outer") return `${sideKey === "front" ? "Front" : "Back"} End`;
  return wallKey === "left_end" ? "Left Side Wall" : "Right Side Wall";
}

/**
 * Priced custom wall rows of a lean-to: [{ wallKey, row, price }] for each
 * wall with a selected panel. Empty unless the lean-to is in "custom" mode.
 */
export function leantoCustomWallItems(lt, { panelPricing = [], panelPriceRegions = {}, regionId = null } = {}) {
  if (!lt || lt.wallMode !== "custom") return [];
  const out = [];
  for (const wallKey of ["outer", "left_end", "right_end"]) {
    const id = lt.customWalls?.[wallKey];
    if (id == null || id === "") continue;
    const row = resolveCustomWallRow({
      panelPricing, panelPriceRegions, regionId, panelPricingId: id,
      span: wallKey === "outer" ? lt.length_ft ?? lt.width_ft : lt.width_ft,
      height: lt.height_ft,
    });
    if (row) out.push({ wallKey, row, price: Number(row.price ?? 0) });
  }
  return out;
}

// ─── STYLE DEFAULT SETUP RESOLVERS ─────────────────────────
// Resolve a style profile's `defaultSetup` (see styleProfiles.js) against the
// live DB rows by NAME. Every resolver is pure and skips anything it cannot
// find — a renamed/missing DB row never breaks the configurator.

const normName = (v) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Loose name match: every word of `needle` appears in `haystack`. */
function nameMatches(haystack, needle) {
  const h = normName(haystack);
  return normName(needle).split(" ").filter(Boolean).every((w) => h.includes(w));
}

/**
 * Find a row by name: exact normalized match first, then loose word match.
 * The exact pass keeps "White" from resolving to "Bright White" (both contain
 * the word "white") when both rows exist.
 */
function findByName(rows, needle, getName) {
  const list = (rows ?? []).filter(Boolean);
  const exact = normName(needle);
  return (
    list.find((r) => normName(getName(r)) === exact) ??
    list.find((r) => nameMatches(getName(r), needle)) ??
    null
  );
}

const HEX_COLOR_PATTERN = /^#[0-9a-f]{6}$/i;

/**
 * Resolve a color selection to its option row. Style defaults may use an exact
 * hex value when the desired color is not part of the database palette.
 */
export function resolveSelectedColorOption(colorOptions = [], groupId, selection) {
  if (typeof selection === "string" && HEX_COLOR_PATTERN.test(selection.trim())) {
    const hexCode = selection.trim().toUpperCase();
    return {
      color_option_id: hexCode,
      color_group_id: groupId,
      name: hexCode,
      hex_code: hexCode,
      upcharge: 0,
    };
  }
  return (colorOptions ?? []).find(
    (o) => o.color_option_id === selection && o.color_group_id === groupId
  ) ?? null;
}

/**
 * Resolve `{ [groupName]: optionName | hexCode }` color defaults to
 * `{ [color_group_id]: color_option_id | hexCode }` for colorSelections. Group
 * and named options are matched by name (option must live in that group).
 */
export function resolveDefaultColorSelections(colorGroups = [], colorOptions = [], colorDefaults = {}) {
  const result = {};
  for (const [groupName, optionName] of Object.entries(colorDefaults ?? {})) {
    const group = findByName(colorGroups, groupName, (g) => g.name);
    if (!group) continue;
    const groupOptions = (colorOptions ?? []).filter((o) => o.color_group_id === group.color_group_id);
    if (typeof optionName === "string" && HEX_COLOR_PATTERN.test(optionName.trim())) {
      const hexCode = optionName.trim().toUpperCase();
      const opt = groupOptions.find((o) => String(o.hex_code ?? "").toUpperCase() === hexCode);
      result[group.color_group_id] = opt?.color_option_id ?? hexCode;
      continue;
    }
    const opt = findByName(groupOptions, optionName, (o) => o.name);
    if (opt) result[group.color_group_id] = opt.color_option_id;
  }
  // Roof / Siding (wall) / Trim with no default (e.g. A Frame Carport has no
  // color setup): pick the real color option closest to the standard shade
  // the 3D used to show, preferring no-upcharge colors — so the 3D, the
  // Colors tab, the estimate and the order form all name the same color.
  const STANDARD_HEX = { roof: "#C89B68", wall: "#E0E0E0", trim: "#C89B68" };
  // Roof and Trim start on "Tan" (reference carport quote); Siding keeps the
  // closest-match pick below.
  const DEFAULT_COLOR_NAME = { roof: "Tan", trim: "Tan" };
  const rgb = (hex) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? "").trim());
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  for (const group of colorGroups ?? []) {
    if (result[group.color_group_id] != null || group.is_active === false) continue;
    const target = String(group.render_target ?? "").toLowerCase()
      || (/^trim$/i.test(String(group.name ?? "").trim()) ? "trim" : "");
    const want = rgb(STANDARD_HEX[target]);
    if (!want) continue;
    const defaultName = String(DEFAULT_COLOR_NAME[target] ?? "").toLowerCase();
    const named = defaultName && (colorOptions ?? []).find((o) => o.color_group_id === group.color_group_id && o.is_active !== false
      && String(o.name ?? "").trim().toLowerCase() === defaultName);
    if (named) { result[group.color_group_id] = named.color_option_id; continue; }
    const candidates = (colorOptions ?? []).filter((o) => o.color_group_id === group.color_group_id && o.is_active !== false && rgb(o.hex_code));
    const free = candidates.filter((o) => !(Number(o.upcharge) > 0));
    const pool = free.length ? free : candidates;
    let best = null, bestD = Infinity;
    for (const o of pool) {
      const c = rgb(o.hex_code);
      const d = (c[0] - want[0]) ** 2 + (c[1] - want[1]) ** 2 + (c[2] - want[2]) ** 2;
      if (d < bestD) { best = o; bestD = d; }
    }
    if (best) result[group.color_group_id] = best.color_option_id;
  }
  return result;
}

/**
 * Resolve `{ [featureName]: optionName }` add-on defaults to the
 * addOnItems-shaped map `{ [feature_id]: { featureId, featureName, description,
 * price } }`. Matched by feature name (or render_key) and option name.
 */
export function resolveDefaultAddOns(features = [], options = [], addonDefaults = {}) {
  const result = {};
  for (const [featureName, optionName] of Object.entries(addonDefaults ?? {})) {
    const feat =
      findByName(features, featureName, (f) => f.name) ??
      findByName(features, featureName, (f) => f.render_key);
    if (!feat) continue;
    const opt = findByName(
      (options ?? []).filter((o) => o.feature_id === feat.feature_id),
      optionName,
      (o) => o.name
    );
    if (!opt) continue;
    result[feat.feature_id] = {
      featureId: feat.feature_id,
      featureName: feat.name,
      description: opt.name,
      price: Number(opt.price ?? 0),
    };
  }
  return result;
}

/**
 * Replace legacy window rows with options from the active "Windows" feature.
 * The feature and option IDs come from the loaded database rows, never constants.
 * Namespaced item IDs prevent collisions with metal_s_door_window_item IDs.
 * Legacy rows are retained only when no active Windows feature is available.
 */
export function mergeActiveWindowOptions(doorWindowItems = [], features = [], options = [], regionId = undefined) {
  const windowsMerged = mergeFeatureOptions(doorWindowItems ?? [], features, options, ["windows"], "window", regionId);
  // Frameouts follow the same rule. "Custom Frameout" is a separate feature
  // (priced by size range) and is not listed here.
  return mergeFeatureOptions(windowsMerged, features, options, ["frameout", "frame out"], "frameout", regionId);
}

// Swap the legacy rows of one item type for the options of its active feature.
// regionId: undefined = no region filter; null = no region selected yet.
function mergeFeatureOptions(source, features, options, featureKeys, itemType, regionId) {
  const feature = (features ?? []).find(
    (f) => f?.is_active !== false && featureKeys.includes(normalizeFeatureKey(f?.name))
  );
  if (!feature) return source;

  let rows = (options ?? []).filter(
    (option) => option?.feature_id === feature.feature_id && option?.is_active !== false && option?.option_id != null
  );
  if (regionId !== undefined) rows = optionsForRegion(rows, regionId);
  const activeOptions = rows.map((option) => ({
    item_id: `feature-option:${option.option_id}`,
    option_id: option.option_id,
    feature_id: option.feature_id,
    name: option.name,
    price: Number(option.price ?? 0),
    item_type: itemType,
    sort_order: option.sort_order ?? 0,
    source: "metal_s_feature_option",
  }));

  // Insert the active options where the legacy group appeared so the
  // Doors & Windows tab keeps its existing card order.
  const merged = [];
  let inserted = false;
  for (const item of source) {
    if (String(item?.item_type ?? "").toLowerCase() === itemType) {
      if (!inserted) {
        merged.push(...activeOptions);
        inserted = true;
      }
    } else {
      merged.push(item);
    }
  }
  if (!inserted) merged.push(...activeOptions);
  return merged;
}

// Rows offered in a region: mapped to it, or with no region mapping at all.
// Same name twice → the row mapped to the region wins. Keeps the row order.
function optionsForRegion(rows, regionId) {
  const byName = new Map();
  for (const row of rows) {
    const regionIds = (row.metal_m_region_feature_option ?? []).map((m) => String(m.region_id));
    const isMatch = regionId != null && regionIds.includes(String(regionId));
    if (regionIds.length > 0 && !isMatch) continue;
    const key = String(row.name ?? "").trim().toLowerCase();
    const prev = byName.get(key);
    if (!prev || (isMatch && !prev.isMatch)) byName.set(key, { row, isMatch });
  }
  return [...byName.values()].map((entry) => entry.row);
}

/**
 * Resolve default opening specs to the doorWindowSelections shape
 * (`{ [wall]: [{ item_id, name, price, item_type, posFt, sillFt }] }`).
 *
 * Each spec: `{ wall, type, widthFt, heightFt, posFt, sillFt } | { wall, type,
 * widthIn, heightIn, posFt, sillFt } | { wall, type, nameHint }`. Items are
 * matched within the item_type candidates: nameHint narrows the pool first (so
 * "prehung" wins over a same-size walk-in door), then the parsed WxH (within
 * 0.25ft) picks the item. Specs whose item can't be found are skipped.
 */
export function resolveDefaultOpenings(doorWindowItems = [], openingSpecs = []) {
  const result = { left: [], back: [], right: [], front: [] };
  for (const spec of openingSpecs ?? []) {
    const wall = String(spec?.wall ?? "").toLowerCase();
    if (!(wall in result)) continue;
    let pool = (doorWindowItems ?? []).filter(
      (it) => String(it.item_type ?? "").toLowerCase() === String(spec.type ?? "").toLowerCase()
    );
    if (spec.nameHint) {
      const hinted = pool.filter((it) => nameMatches(it.name, spec.nameHint));
      if (hinted.length > 0) pool = hinted;
    }
    const wantW = spec.widthFt ?? (spec.widthIn != null ? spec.widthIn / 12 : null);
    const wantH = spec.heightFt ?? (spec.heightIn != null ? spec.heightIn / 12 : null);
    const item =
      (wantW != null && wantH != null
        ? pool.find((it) => {
            const d = parseOpeningDimensions(it.name);
            return d && Math.abs(d.widthFt - wantW) <= 0.25 && Math.abs(d.heightFt - wantH) <= 0.25;
          })
        : null) ??
      (spec.nameHint ? pool[0] ?? null : null);
    if (!item) continue;
    result[wall].push({
      item_id: item.item_id,
      name: item.name,
      price: Number(item.price ?? 0),
      item_type: item.item_type,
      posFt: spec.posFt ?? 0,
      sillFt: spec.sillFt ?? 0,
    });
  }
  return result;
}



/**
 * Look up flat wall prices from metal_m_panel_pricing using each wall's own
 * size (side walls: sideWidth × height; end walls: width × height), region,
 * panel type, and siding style.
 *
 * panelPricing:      rows from metal_m_panel_pricing (each with panel_type_id).
 * panelTypes:        rows from metal_s_panel_type (panel_type_id, panel_name, location_type).
 * panelPriceRegions: map of panel_pricing_id → region_id[] (from metal_m_region_panelprice_matrix).
 * regionId:          the selected region id; region-linked rows take priority
 *                    over unrestricted rows (null = default pricing only).
 * width:             end-wall (front/back) span used for the width band match.
 * sideWidth:         side-wall (left/right) span; falls back to width when omitted.
 * sidingStyle:       siding style to match against metal_m_panel_pricing.siding_style
 *                    ("Horizontal" / "Vertical"). Defaults to "Horizontal".
 *
 * Matching: the wall span must fall within [width, max_width ?? width]. Enclosed and
 * Gable walls also match height exactly (null height = wildcard) and the siding
 * style (null/empty siding_style = wildcard). Rows with a non-matching explicit
 * style are excluded. Within the matching rows, region-linked rows win over
 * unrestricted rows, then exact siding style over wildcard, then exact height
 * over wildcard. Returns { sidePrice, endPrice, gableEndPrice } (all per single wall).
 */
export function lookupWallPanelPrices({ panelPricing = [], panelTypes = [], panelPriceRegions = {}, featureId, regionId, width, sideWidth = null, height, sidingStyle = "Horizontal" }) {
  const w = Number(width);
  // Side walls (left/right) span the building length; end walls (front/back)
  // span the building width. sideWidth lets each wall type match its own span.
  const sw = sideWidth == null || sideWidth === "" ? w : Number(sideWidth);
  const h = Number(height);
  const rid = regionId == null || regionId === "" ? null : Number(regionId);

  const findPanelType = (locationType, keyword) =>
    (panelTypes ?? []).find(
      (t) =>
        String(t.location_type ?? "").toLowerCase() === locationType &&
        String(t.panel_name ?? "").toLowerCase().includes(keyword)
    );

  // "closed" matches both "Fully Closed" and "Fully Enclosed" (the latter
  // contains "closed" as a substring) — the DB uses both spellings.
  const enclosedSideType = findPanelType("side", "closed");
  const enclosedEndType = findPanelType("end", "closed");
  const gableEndType = findPanelType("end", "gable");

  const regionIdsFor = (row) => {
    const ids = panelPriceRegions?.[String(row.panel_pricing_id)];
    return Array.isArray(ids) ? ids : [];
  };

  const findPrice = (panelTypeId, { matchHeight = true, matchSidingStyle = null, matchWidth = w } = {}) => {
    if (panelTypeId == null) return 0;
    const style = String(matchSidingStyle ?? "").trim().toLowerCase();
    const matches = (panelPricing ?? [])
      .filter((row) => Number(row.panel_type_id) === Number(panelTypeId))
      .filter((row) => featureId == null || Number(row.feature_id) === Number(featureId))
      .filter((row) => {
        const minW = row.width != null ? Number(row.width) : null;
        const maxW = row.max_width != null ? Number(row.max_width) : minW;
        if (Number.isFinite(matchWidth) && minW != null && matchWidth < minW) return false;
        if (Number.isFinite(matchWidth) && maxW != null && matchWidth > maxW) return false;
        return true;
      })
      .filter((row) => {
        if (!matchHeight || row.height == null) return true; // wildcard: matches any height
        return Number.isFinite(h) && Number(row.height) === h;
      })
      .filter((row) => {
        // Siding style: null/empty rows are wildcards (match any style); any
        // other row must match the requested style exactly (case-insensitive).
        if (!style) return true;
        const rowStyle = String(row.siding_style ?? "").trim().toLowerCase();
        return rowStyle === "" || rowStyle === style;
      });

    // Region preference: region-linked rows win over unrestricted rows.
    const regionLinked = matches.filter((row) =>
      rid != null && regionIdsFor(row).some((id) => Number(id) === rid)
    );
    const unrestricted = matches.filter((row) => regionIdsFor(row).length === 0);
    let pool = regionLinked.length > 0 ? regionLinked : unrestricted;
    if (pool.length === 0) return 0;

    // Prefer an exact siding style match over a wildcard row within the pool.
    if (style) {
      const exactStyle = pool.filter(
        (row) => String(row.siding_style ?? "").trim().toLowerCase() === style
      );
      if (exactStyle.length > 0) pool = exactStyle;
    }

    // Prefer an exact height match over a wildcard row within the chosen pool.
    if (matchHeight) {
      const exact = pool.find((row) => row.height != null && Number(row.height) === h);
      if (exact) pool = [exact];
    }

    return Number((pool[0]).price ?? 0);
  };

  return {
    // Side walls match their own span (the building length when sideWidth is given).
    sidePrice: findPrice(enclosedSideType?.panel_type_id, { matchHeight: true, matchWidth: sw }),
    endPrice: findPrice(enclosedEndType?.panel_type_id, { matchHeight: true }),
    gableEndPrice: findPrice(gableEndType?.panel_type_id, { matchHeight: true, matchSidingStyle: sidingStyle }),
  };
}

/**
 * Look up the flat price for a single wall from metal_m_panel_pricing using the
 * wall's own size (span × height), region, panel type, and siding style — the
 * same matching rules as lookupWallPanelPrices, but for one arbitrary wall
 * (e.g. a Center Storage wall).
 *
 * locationType:  metal_s_panel_type.location_type ("side" | "end").
 * keyword:       panel-name keyword to match ("closed" | "gable").
 * width:         wall span (ft) used for the width band match.
 * height:        wall height (ft). Exact-height rows win over wildcard rows.
 * sidingStyle:   empty string = any/style-agnostic (used for fully enclosed
 *                walls); otherwise must match ("Horizontal"/"Vertical").
 *
 * Region preference: region-linked rows win over unrestricted rows, then exact
 * siding style over wildcard, then exact height over wildcard.
 */
export function lookupWallPanelPrice({ panelPricing = [], panelTypes = [], panelPriceRegions = {}, featureId, regionId, locationType = "end", keyword = "closed", width, height, sidingStyle = "", roundUpSpan = false, prorate = false }) {
  let span = Number(width);
  const h = Number(height);
  const rid = regionId == null || regionId === "" ? null : Number(regionId);

  const panelTypeId = (panelTypes ?? []).find(
    (t) =>
      String(t.location_type ?? "").toLowerCase() === locationType &&
      String(t.panel_name ?? "").toLowerCase().includes(keyword)
  )?.panel_type_id;

  if (panelTypeId == null) return 0;

  // roundUpSpan: when NO row of this panel type covers the span (e.g. a 9'
  // Center Storage end cap vs wall rows that start at 12'), price the next
  // size up — the smallest row width ≥ span. Exact bands still win.
  if (roundUpSpan && Number.isFinite(span)) {
    const typed = (panelPricing ?? []).filter((row) =>
      Number(row.panel_type_id) === Number(panelTypeId) &&
      (featureId == null || Number(row.feature_id) === Number(featureId))
    );
    const covered = typed.some((row) => {
      const minW = row.width != null ? Number(row.width) : null;
      const maxW = row.max_width != null ? Number(row.max_width) : minW;
      return (minW == null || span >= minW) && (maxW == null || span <= maxW);
    });
    if (!covered) {
      const nextUp = typed
        .map((row) => Number(row.width))
        .filter((v) => Number.isFinite(v) && v >= span)
        .sort((a, b) => a - b)[0];
      if (nextUp != null) span = nextUp;
    }
  }

  const style = String(sidingStyle ?? "").trim().toLowerCase();
  const regionIdsFor = (row) => {
    const ids = panelPriceRegions?.[String(row.panel_pricing_id)];
    return Array.isArray(ids) ? ids : [];
  };

  const matches = (panelPricing ?? [])
    .filter((row) => Number(row.panel_type_id) === Number(panelTypeId))
    .filter((row) => featureId == null || Number(row.feature_id) === Number(featureId))
    .filter((row) => {
      const minW = row.width != null ? Number(row.width) : null;
      const maxW = row.max_width != null ? Number(row.max_width) : minW;
      if (Number.isFinite(span) && minW != null && span < minW) return false;
      if (Number.isFinite(span) && maxW != null && span > maxW) return false;
      return true;
    })
    .filter((row) => {
      // null height = wildcard (matches any height)
      if (row.height == null) return true;
      return Number.isFinite(h) && Number(row.height) === h;
    })
    .filter((row) => {
      if (!style) return true;
      const rowStyle = String(row.siding_style ?? "").trim().toLowerCase();
      return rowStyle === "" || rowStyle === style;
    });

  // Region preference: region-linked rows win over unrestricted rows.
  const regionLinked = matches.filter((row) =>
    rid != null && regionIdsFor(row).some((id) => Number(id) === rid)
  );
  const unrestricted = matches.filter((row) => regionIdsFor(row).length === 0);
  let pool = regionLinked.length > 0 ? regionLinked : unrestricted;
  if (pool.length === 0) return 0;

  // Prefer an exact siding style match over a wildcard row within the pool.
  if (style) {
    const exactStyle = pool.filter(
      (row) => String(row.siding_style ?? "").trim().toLowerCase() === style
    );
    if (exactStyle.length > 0) pool = exactStyle;
  }

  // Prefer an exact height match over a wildcard row within the chosen pool.
  const exact = pool.find((row) => row.height != null && Number(row.height) === h);
  if (exact) pool = [exact];

  const price = Number(pool[0].price ?? 0);
  // prorate: charge only the part of the row's full width that is used
  // (a 15' wall on a 0-20' row = 15/20 of its price).
  const fullWidth = Number(pool[0].max_width ?? pool[0].width);
  const usedWidth = Number(width);
  if (prorate && usedWidth > 0 && fullWidth > usedWidth) return round2((price * usedWidth) / fullWidth);
  return price;
}

// ─── FEATURE RATE LOOKUP (metal_m_feature_rate) ─────────────

/**
 * Look up an active per-unit rate from metal_m_feature_rate rows.
 * Returns the rate as a positive number, or null when not found.
 */
export function lookupFeatureRate(rates, featureId, unit = "linear_ft") {
  if (featureId == null) return null;
  const row = (rates ?? []).find(
    (r) => r.feature_id === featureId && r.unit === unit && r.is_active !== false
  );
  const rate = Number(row?.rate);
  return Number.isFinite(rate) && rate > 0 ? rate : null;
}

// ─── GUTTER & DOWNSPOUT PRICING ─────────────────────────────

function round2(value) {
  return Math.round(value * 100) / 100;
}

/**
 * Pure gutter/downspout price calculation. No side effects, no UI access.
 *
 * Pricing rules (all lengths in feet, prices in USD):
 * - One side ("left" | "right"): gutterLF = buildingLength + 2
 * - Both sides: gutterLF = (buildingLength + 2) * 2
 * - Downspouts (only when gutters are selected):
 *   downspoutLF = (tallestSidewallHeight + 1.5) * downspoutCount
 * - gutterPrice = gutterLF * ratePerLF; downspoutPrice = downspoutLF * ratePerLF
 * - Prices are identical in all regions.
 *
 * Validation: negative/NaN building length clamps to 0; downspoutCount clamps
 * to an integer 0-10; a missing leg height yields downspoutLF = 0; an unknown
 * gutterSelection is treated as "none".
 *
 * @param {Object} params
 * @param {number} params.buildingLength     Building length in feet (width is NOT used).
 * @param {number[]} [params.sidewallHeights] Leg heights (feet) across the center section and any left/right sections.
 * @param {"none"|"left"|"right"|"both"} [params.gutterSelection]
 * @param {number} [params.downspoutCount]   Integer 0-10.
 * @param {number} params.ratePerLF          Rate per linear foot from metal_m_feature_rate (via lookupFeatureRate). Required — no hardcoded fallback.
 * @returns {{ gutterLF: number, gutterPrice: number, downspoutLF: number, downspoutPrice: number }}
 */
export function calculateGutterPricing({
  buildingLength,
  sidewallHeights = [],
  gutterSelection = "none",
  downspoutCount = 0,
  ratePerLF,
} = {}) {
  const selection = ["none", "left", "right", "both"].includes(gutterSelection) ? gutterSelection : "none";

  // Downspouts are only priced when gutters are selected.
  if (selection === "none") {
    return { gutterLF: 0, gutterPrice: 0, downspoutLF: 0, downspoutPrice: 0 };
  }

  // The rate must come from metal_m_feature_rate (no hardcoded fallback) —
  // a missing or invalid rate means no pricing.
  const rate = Number(ratePerLF);
  if (!Number.isFinite(rate) || rate <= 0) {
    return { gutterLF: 0, gutterPrice: 0, downspoutLF: 0, downspoutPrice: 0 };
  }

  // Clamp building length to a non-negative finite number.
  const lengthNum = Number(buildingLength);
  const lengthFt = Number.isFinite(lengthNum) ? Math.max(0, lengthNum) : 0;

  // Clamp downspout count to an integer 0-10.
  const count = Math.min(10, Math.max(0, Math.trunc(Number(downspoutCount) || 0)));

  // Tallest sidewall height across the center section and any left/right
  // sections that exist. A missing/invalid leg height yields no downspout length.
  const heights = (Array.isArray(sidewallHeights) ? sidewallHeights : [])
    .filter((v) => v != null && v !== "")
    .map(Number)
    .filter((n) => Number.isFinite(n) && n >= 0);
  const tallestSidewall = heights.length ? Math.max(...heights) : null;

  // Per-side run: building length + 2 ft; both sides doubles the run.
  // TODO: Wraparound corner sections — add 2 ft for each "standard carport
  // wraparound" corner (up to 4: left-front, left-back, right-front, right-back).
  // Skipped: the codebase has no wraparound concept yet.
  const gutterLF = selection === "both" ? (lengthFt + 2) * 2 : lengthFt + 2;

  const downspoutLF = tallestSidewall == null ? 0 : (tallestSidewall + 1.5) * count;

  return {
    gutterLF: round2(gutterLF),
    gutterPrice: round2(gutterLF * rate),
    downspoutLF: round2(downspoutLF),
    downspoutPrice: round2(downspoutLF * rate),
  };
}

// ─── FORMATTERS ────────────────────────────────────────────

export function formatCurrency(value) {
  return `$${Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// Upcharge label (e.g. color premiums): "+$25.00" when positive, empty when none.
export function formatUpcharge(value) {
  const amt = Number(value ?? 0);
  return amt > 0 ? `+${formatCurrency(amt)}` : "";
}

// "Burgundy (+$25.00)" when a premium applies, just "Burgundy" when none.
export function formatColorLabel(name, value) {
  const up = formatUpcharge(value);
  return up ? `${name} (${up})` : name;
}

// ─── COLOR GROUP VISIBILITY ─────────────────────────────────
// Wall-cladding color groups (Siding, Wainscot) only apply when the building
// actually has walls to clad. `walls` is the 3D walls map
// ({ front, back, left, right } → false | true | "enclosed" | "gable" |
// "top_N" | "ext_gable_N"). Wainscot additionally needs full-height cladding —
// the two-tone lower band renders only on enclosed walls, not on gable wedges
// or partial top/ext-gable strips.
// The roll-up door color group: 3D Part "rollup_door", or named like one.
export function isRollupColorGroup(group) {
  return [group?.render_target, group?.name].some((v) => /roll[\s_-]?up|garage[\s_-]?door/i.test(String(v ?? "")));
}

export function isColorGroupVisible(group, walls, { hasRollupDoor = false } = {}) {
  if (isRollupColorGroup(group)) return hasRollupDoor;
  const target = String(group?.render_target ?? "").toLowerCase();
  const name = String(group?.name ?? "").toLowerCase();
  const isWainscot = target === "two_tone" || /wainscot|two[- ]?tone/.test(name);
  const isSiding = target === "wall" || /siding/.test(name);
  const wallTypes = Object.values(walls ?? {});
  if (isWainscot) return wallTypes.some((v) => v === true || v === "enclosed");
  if (isSiding) return wallTypes.some(Boolean);
  return true;
}

export function formatCurrencyInput(value) {
  const digits = String(value).replace(/[^0-9.]/g, "");
  return digits;
}

export function parseCurrencyInput(value) {
  return String(value).replace(/[^0-9.]/g, "");
}
