import { calcPanelOptionPrice, deriveCustomRenderType, deriveCustomSidingStyle, resolveSelectedColorOption, leantoWallLabel } from "../data/metalBuildings.data";
import { getStyleProfile } from "../data/styleProfiles";
import { buildOrderForm } from "./orderForm.utils";
import { doorSwingOf, rollupCornersOf, rollupSealOf, rollupOpenerOf, ROLLUP_SEALS, ROLLUP_OPENERS } from "../data/openings";

// Seal / Opener rows for a roll-up — only when something other than the
// default ("No Seal" / "None") is picked.
// The Opener row carries its price (Other Fees "Easy Door Opener").
function rollupExtraRows(seal, opener, openerPrice = 0, sealPrice = 0) {
  return [
    ...(seal && seal !== ROLLUP_SEALS[0] ? [{ label: 'Seal', value: seal, price: Number(sealPrice) || 0 }] : []),
    ...(opener && opener !== ROLLUP_OPENERS[0] ? [{ label: 'Opener', value: opener, price: Number(openerPrice) || 0 }] : []),
  ];
}

// "Sidewall Header Bar" row under an opening that is charged for one.
const headerBarRows = (item) =>
  item.headerBar > 0 ? [{ label: 'Sidewall Header Bar', price: item.headerBar }] : [];

const DOOR_WINDOW_DOOR_TYPES = new Set([
  "door",
  "rollup_door",
  "walk_in_door",
  "walk-in_door",
  "frame_out",
  "frameout",
  "ramp",
]);

const DOOR_WINDOW_WINDOW_TYPES = new Set([
  "window",
  "vent",
  "louver",
  "accessory",
]);

const STRUCTURAL_ADDON_MAPPINGS = [
  { label: "Installation Surface", keywords: ["installation", "surface"] },
  { label: "Roof Pitch", keywords: ["pitch"] },
  { label: "Roof Overhang", keywords: ["overhang"] },
  { label: "Trusses", keywords: ["truss"] },
  { label: "Gauge", keywords: ["gauge"] },
  { label: "Brace", keywords: ["brace"] },
  { label: "Engineer Certified", keywords: ["certif", "engineer"] },
];

function findFeatureById(features, featureId) {
  return features?.find((f) => f.feature_id === featureId) ?? null;
}

function matchesStructuralMapping(item, feature, mapping) {
  const haystack = `${feature?.name ?? ""} ${feature?.render_key ?? ""} ${item?.description ?? ""}`.toLowerCase();
  return mapping.keywords.some((kw) => haystack.includes(kw.toLowerCase()));
}

function findColorOption(colorGroups, colorOptions, colorSelections, groupName, renderTarget = null) {
  const group = colorGroups?.find(
    (g) => g.name?.toLowerCase() === groupName.toLowerCase()
  ) ?? (renderTarget ? colorGroups?.find((g) => g.render_target === renderTarget) : null);
  if (!group) return null;
  const selectedId = colorSelections?.[group.color_group_id];
  if (!selectedId) return null;
  return resolveSelectedColorOption(colorOptions, group.color_group_id, selectedId);
}

// Standard colors the 3D preview uses when a part has no color picked
// (ConfiguratorViewV1 roofColor / wallColor / trimColor fallbacks).
const STANDARD_COLOR_HEX = { Roof: "#C89B68", Trim: "#C89B68", Siding: "#E0E0E0" };

// Order Form color for a part with no pick: the group's option with the
// standard hex (its real name), else "Standard" with that swatch. null when
// the building has no such color group.
function standardColorOption(colorGroups, colorOptions, groupName) {
  const hex = STANDARD_COLOR_HEX[groupName];
  const group = colorGroups?.find((g) => g.name?.toLowerCase() === groupName.toLowerCase());
  if (!hex || !group) return null;
  const opt = (colorOptions ?? []).find((o) => o.color_group_id === group.color_group_id
    && String(o.hex_code ?? "").toUpperCase() === hex);
  return opt ?? { name: "Standard", hex_code: hex };
}

function buildWallPanelItems({
  panelFeature,
  panelLocations,
  panelOptions,
  customWallRows,
  wallSelections,
  width,
  length,
  wallMode,
  wallPanelPrices,
  sidingStyle = "Horizontal",
}) {
  if (!panelFeature || !panelLocations?.length) return [];

  // "Enclosed" walls are priced from metal_m_panel_pricing per individual wall
  // (left/right sidewalls, front/back end walls) using that wall's own size and
  // the current region. Each priced wall also shows a no-price
  // "<wall> Siding" row with the siding style used in the price lookup.
  if (wallMode === "enclosed") {
    const side = Number(wallPanelPrices?.side ?? 0);
    const end = Number(wallPanelPrices?.end ?? 0);
    const locs = panelLocations.filter((l) => l.location_type === "side" || l.location_type === "end");
    return locs
      .flatMap((loc) => {
        const price = loc.location_type === "end" ? end : side;
        if (price <= 0) return [];
        const label = String(loc.name ?? "").replace(/\s*Gable\s*/gi, " ").trim();
        return [
          { label, value: "Fully Enclosed", price },
          { label: `${label} Siding`, value: sidingStyle },
        ];
      });
  }

  // "Gable" mode prices only the end walls (front/back) from the flat gable-end
  // price; side walls stay open. Each priced end wall also shows a no-price
  // "<wall> Siding" row with the siding style used in the price lookup.
  if (wallMode === "gable") {
    const gableEnd = Number(wallPanelPrices?.gableEnd ?? 0);
    const locs = panelLocations.filter((l) => l.location_type === "end");
    return locs
      .flatMap((loc) => {
        if (gableEnd <= 0) return [];
        const label = String(loc.name ?? "").replace(/\s*Gable\s*/gi, " ").trim();
        return [
          { label, value: "Gable End", price: gableEnd },
          { label: `${label} Siding`, value: sidingStyle },
        ];
      });
  }

  // "Custom" mode (ConfiguratorViewV1): customWallRows holds each wall's
  // metal_m_panel_pricing row for the current size and region (price = null
  // when none fits). Without it the legacy metal_s_panel_option path below
  // handles the selection (e.g. ConfiguratorViewV2).
  if (wallMode === "custom" && customWallRows) {
    return panelLocations.flatMap((loc) => {
      const row = customWallRows[loc.location_id];
      if (!row || deriveCustomRenderType(row) === false) return [];
      const name = (row.option_name ?? "Custom Panel").replace(/^(horizontal|vertical)\s+/i, "");
      const label = String(loc.name ?? "").replace(/\s*Gable\s*/gi, " ").replace(/sidewall/gi, "Side").trim();
      const siding = deriveCustomSidingStyle(row);
      return [
        // The siding direction has its own row, so drop it from the panel name.
        row.price == null ? { label, value: `${name} (price not set)` } : { label, value: name, price: Number(row.price) },
        { label: `${label} Siding`, value: siding ? siding.charAt(0).toUpperCase() + siding.slice(1) : sidingStyle },
      ];
    });
  }

  if (!panelOptions?.length) return [];

  const locs = panelLocations.filter((l) => l.feature_id === panelFeature.feature_id);
  const opts = panelOptions.filter((o) => o.feature_id === panelFeature.feature_id);

  return locs
    .map((loc) => {
      const selectedOptId = wallSelections?.[loc.location_id];
      if (!selectedOptId) return null;
      // Show all selected wall panels that have a non-zero price.
      const opt = opts.find((o) => o.option_id === selectedOptId);
      if (!opt) return null;
      const price = calcPanelOptionPrice(opt, width, length);
      // Skip no-op / free rows (e.g. explicitly set "Open (No Panel)").
      if (price <= 0) return null;
      return {
        label: loc.name,
        value: opt.name,
        price,
      };
    })
    .filter(Boolean);
}

/**
 * "Add J-Trim (Sides)" rows for the estimate's Structure Details — one
 * "<Left|Right> Side J-Trim" row per side that has a lean-to (labels derive
 * from the lean-to side, not the DB wall names). Each row is inserted right
 * after that side's wall panel rows (panel + "… Siding"); when the side has no
 * wall rows it falls back to the end of the wall block. Rows are value-only
 * (no price), matching the "… Siding" rows. Returns the wall rows unchanged
 * unless J-Trim is added.
 *
 * "Add J-Trim (Sides & Ends)" (Custom walls) also adds a row under every wall
 * that has a panel, right after its "… Siding" row.
 */
function buildJTrimItems(wallItems, leantos, jTrimSelection) {
  if (!String(jTrimSelection ?? "").startsWith("Add J-Trim")) return wallItems;
  const items = jTrimSelection === "Add J-Trim (Sides & Ends)"
    ? wallItems.flatMap((item) => (/ Siding$/.test(item.label)
      ? [item, { label: item.label.replace(/ Siding$/, " J-Trim"), value: jTrimSelection }]
      : [item]))
    : [...wallItems];
  for (const sideKey of ["left", "right"]) {
    if (!leantos?.some((lt) => lt.side_key === sideKey)) continue;
    // This side already has its row from the wall panel above.
    if (items.some((item) => / J-Trim$/.test(item.label) && item.label.toLowerCase().includes(sideKey))) continue;
    const row = {
      label: `${sideKey === "left" ? "Left" : "Right"} Side J-Trim`,
      value: jTrimSelection,
    };
    // Insert after the last wall row belonging to this side (its panel row and
    // any "<wall> Siding" row).
    let idx = -1;
    for (let i = items.length - 1; i >= 0; i--) {
      if (String(items[i].label ?? "").toLowerCase().includes(sideKey)) { idx = i; break; }
    }
    if (idx >= 0) items.splice(idx + 1, 0, row);
    else items.push(row);
  }
  return items;
}

function buildDoorWindowItems(doorWindowSelections, doorWindowItems, headerBarPriceOf = () => 0) {
  const items = [];
  if (!doorWindowSelections) return items;

  for (const [wall, entries] of Object.entries(doorWindowSelections)) {
    if (!Array.isArray(entries) || entries.length === 0) continue;
    const wallLabel = wall.charAt(0).toUpperCase() + wall.slice(1);
    for (const [idx, entry] of entries.entries()) {
      const dbItem = doorWindowItems?.find((i) => i.item_id === entry.item_id);
      const type = dbItem?.item_type ?? entry.item_type ?? (String(entry.name ?? "").toLowerCase().includes("window") ? "window" : "");
      items.push({
        wall,
        wallLabel,
        item_id: entry.item_id,
        name: entry.name,
        price: Number(entry.price ?? 0),
        type,
        swing: doorSwingOf({ ...entry, item_type: type }),
        corners: rollupCornersOf({ ...entry, item_type: type }),
        seal: rollupSealOf({ ...entry, item_type: type }),
        opener: rollupOpenerOf({ ...entry, item_type: type }),
        headerBar: Number(headerBarPriceOf(wall, idx)) || 0,
      });
    }
  }
  return items;
}

function buildLeantoOpeningItems(leantos, openerPrice = 0, sealPriceOf = () => 0) {
  const items = [];
  if (!leantos?.length) return items;
  for (const lt of leantos) {
    if (!lt.openings) continue;
    const sideLabel = lt.side_key ? lt.side_key.charAt(0).toUpperCase() + lt.side_key.slice(1) : "";
    for (const [wallKey, entries] of Object.entries(lt.openings)) {
      if (!Array.isArray(entries)) continue;
      for (const entry of entries) {
        items.push({
          label: entry.name,
          value: `${sideLabel} Lean-To ${wallKey}`,
          price: Number(entry.price ?? 0),
        });
        const swing = doorSwingOf(entry);
        if (swing) items.push({ label: 'Hinges', value: swing });
        const corners = rollupCornersOf(entry);
        if (corners) items.push({ label: 'Corners', value: corners });
        items.push(...rollupExtraRows(rollupSealOf(entry), rollupOpenerOf(entry), openerPrice, sealPriceOf(entry)));
      }
    }
  }
  return items;
}

function leantoSideLabel(sideKey) {
  return sideKey ? sideKey.charAt(0).toUpperCase() + sideKey.slice(1) : "";
}

/**
 * Build one estimate section per lean-to ("Left Lean", "Right Lean", …) with
 * the full lean-to detail rows:
 *   Base Price / Type / Roof Style / Roof Pitch / Gauge / Brace / Leg Height /
 *   Side Connection Fee.
 *
 * Rows without a data source are skipped so callers that don't supply the
 * per-lean-to UI state (e.g. ConfiguratorViewV2) degrade gracefully.
 */
function buildLeantoSections({
  leantos,
  leantoBasePrices,
  leantoStyles,
  leantoUiOptions,
  leantoRoofPrices,
  leantoPitchPrices,
  leantoConnectionFees,
  gaugeLabel,
  braceLabel,
  certifiedLabel = null,
  leantoCustomWalls = {},
  leantoWrap = {},
}) {
  if (!leantos?.length) return [];
  return leantos
    .map((lt) => {
      const sideLabel = leantoSideLabel(lt.side_key);
      const pfx = `${sideLabel} Lean`;
      const ltUi = leantoUiOptions?.[lt.side_key] ?? {};
      const items = [];

      // Base Price — looked up from metal_m_feature_matrix_price ("Attached
      // Lean To" feature) by the lean-to's Size + selected region
      // (lookupLeantoBasePrice → leantoBasePrices map, keyed by side).
      items.push({
        label: `${pfx} Base Price`,
        // A wrapped corner adds the neighboring lean-to's width (12x25 → 12x37).
        value: `${lt.width_ft}'x${(lt.length_ft ?? lt.width_ft) + (leantoWrap?.[lt.side_key]?.extraFt ?? 0)}'`,
        price: Number(leantoBasePrices?.[lt.side_key] ?? 0),
      });

      // Type — the selected lean-to style name (metal_s_leanto_style).
      const styleName = leantoStyles?.find((s) => s.leanto_style_id === lt.leanto_style_id)?.name;
      if (styleName) items.push({ label: `${pfx} Type`, value: styleName });

      // Storage Depth — "Enclosed Lean with Storage" only (value row, no
      // price): the depth picked in Sides & Ends (leantoUiOptions.storageDepth).
      const ltStorageDepth = Number(ltUi.storageDepth);
      if (String(lt.render_key ?? "").toLowerCase().includes("storage") && ltStorageDepth > 0) {
        items.push({ label: `${pfx} Storage Depth`, value: `${ltStorageDepth}'` });
      }

      // Customize by Wall panels — one row per wall, priced for its size and region.
      for (const cw of leantoCustomWalls[lt.side_key] ?? []) {
        const label = `${pfx} ${leantoWallLabel(lt.side_key, cw.wallKey)}`;
        const name = cw.row.option_name ?? "Custom Panel";
        items.push(cw.row.price == null
          ? { label, value: `${name} (price not set)` }
          : { label, value: name, price: cw.price });
      }

      // Roof Style — per-lean-to selection, priced from the Roof Style matrix
      // (lookupRoofStyleBasePrice by the lean-to's width/length).
      if (ltUi.roofStyle) {
        items.push({
          label: `${pfx} Roof Style`,
          value: ltUi.roofStyle === "Horizontal" ? "A-Frame Horizontal" : "A-Frame Vertical",
          price: Number(leantoRoofPrices?.[lt.side_key] ?? 0),
        });
      }

      if (ltUi.roofPitch) items.push({ label: `${pfx} Roof Pitch`, value: ltUi.roofPitch, price: Number(leantoPitchPrices?.[lt.side_key] ?? 0) });
      if (gaugeLabel) items.push({ label: `${pfx} Gauge`, value: gaugeLabel });
      if (braceLabel) items.push({ label: `${pfx} Brace`, value: braceLabel });
      // Engineer Certified — same choice as the main building (no extra price).
      if (certifiedLabel) items.push({ label: `${pfx} Engineer Certified`, value: certifiedLabel });
      items.push({ label: `${pfx} Leg Height`, value: `${lt.height_ft}'` });

      // Connection Fee — priced from the DB-configured "Connection Fee" options
      // (metal_s_feature_option, matched by the lean-to's Length + region via
      // lookupConnectionFee); omitted when the lean-to is set to "None".
      if (ltUi.sideConnection && ltUi.sideConnection !== "none") {
        items.push({ label: `${pfx} Side Connection Fee`, price: Number(leantoConnectionFees?.[lt.side_key] ?? 0) });
      }

      return { title: `${sideLabel} Lean`, items };
    })
    .filter(Boolean);
}


/**
 * Build a shaped estimate object for the EstimateDetailsDrawer from the
 * configurator's current state.
 */
export function buildEstimate(params) {
  const {
    selectedStyle,
    width,
    length,
    height,
    basePrice = 0,
    // Price of one Easy Roller opener (Other Fees "Easy Door Opener").
    rollupOpenerPrice = 0,
    // (entry) → that roll-up's seal price (Door Seal options, by door size).
    rollupSealPriceOf = () => 0,
    // (wall, idx) → header bar charge of that center section opening.
    headerBarPriceOf = () => 0,
    wallSelections,
    panelFeature,
    panelLocations,
    panelOptions,
    // Custom panels priced for the current size and region (ConfiguratorViewV1).
    customWallRows = null,
    leantoCustomWalls = {},
    // Lean-to corner wraps: side_key → { corners, extraFt } and fee totals.
    leantoWrap = {},
    leantoWrapFees = {},
    panelTypes,
    wallMode,
    walls = {},
    wallPanelPrices,
    storageWallPrices = null,
    storageDepthFt = null,
    sidingStyle = "Horizontal",
    jTrimSelection = null,
    colorGroups,
    colorOptions,
    colorSelections,
    addOnItems = {},
    features = [],
    doorWindowSelections,
    storageOpenings = null,
    doorWindowItems,
    leantos,
    leantoBasePrices = null,
    leantoStyles = [],
    leantoUiOptions = {},
    leantoRoofPrices = {},
    leantoPitchPrices = {},
    leantoConnectionFees = {},
    selectedRegion,
    subtotal = 0,
    grandTotal,
    regionAdjustment = 0,
    taxRate = 0.07,
    deposit = 0,
    discount = 0,
    // Sales Tool → Custom Adjustments (ConfiguratorViewV1): estimate lines and
    // totals. Discounts lower the total and the taxable amount; taxable
    // expenses add to both; non-taxable expenses add to the total only.
    customAdjustmentLines = [],
    customDiscountTotal = 0,
    customTaxableTotal = 0,
    customNonTaxableTotal = 0,
    roofing,
    roofOverhang,
    roofOverhangUpcharge = 0,
    roofPitch,
    roofPitchUpcharge = 0,
    roofStyleBasePrice = 0,
    legHeightPrice = 0,
    // Mono-slope low side (ft) — Leg Height shows "high'xlow'"; null = single value.
    lowSideHeight = null,
    // Snow load upcharge (ConfiguratorViewV1): amount, rate label ("5%") and
    // the delivery ZIP's snow load (psf). Row is listed only with a rate label.
    snowLoadUpcharge = 0,
    snowLoadRatePct = null,
    snowLoadPsf = null,
    // "Roof Only" | "All Paneling" — listed under the Panel Upgrade row.
    panelUpgradeScope = null,
    // [{ label: "<Section> Insulation", value: "Roof, Left Sidewall" }] —
    // listed right under the Insulation Material row (no price).
    insulationAreaRows = [],
    gutterPricing = null,
    gutterSideLabel = null,
    downspoutCount = 0,
    // Chosen roll-up door color option; null when there is no roll-up door.
    rollupDoorColor = null,
    zipCode,
    zipCity,
    zipStateCode,
  } = params;

  const styleName = selectedStyle?.name ?? 'Structure';
  const hasLowSide = lowSideHeight != null && lowSideHeight !== "";
  const title = `${styleName} (${width}×${length}×${height}${hasLowSide ? `×${lowSideHeight}` : ""})`;
  const legHeightText = hasLowSide ? `${height}'x${lowSideHeight}'` : `${height}'`;

  const roofingLabel = roofing === 'Horizontal' ? 'A-Frame Horizontal' : 'A-Frame Vertical';

  const roofColor = findColorOption(colorGroups, colorOptions, colorSelections, 'Roof');
  const trimColor = findColorOption(colorGroups, colorOptions, colorSelections, 'Trim');
  const sidingColor = findColorOption(colorGroups, colorOptions, colorSelections, 'Siding');
  // Wainscot (two-tone lower band) — matched by render_target when the group
  // name varies (e.g. 'Two Tone Siding' in older seed data).
  const wainscotColor = findColorOption(colorGroups, colorOptions, colorSelections, 'Wainscot', 'two_tone');

  // Order Form Colors column (name + hex swatch).
  // Parts with no pick show the standard color the 3D preview uses.
  const formRoof = roofColor ?? standardColorOption(colorGroups, colorOptions, 'Roof');
  const formTrim = trimColor ?? standardColorOption(colorGroups, colorOptions, 'Trim');
  // Siding only matters when the building has walls (an open carport has none).
  const formSiding = wallMode === 'open' ? null : (sidingColor ?? standardColorOption(colorGroups, colorOptions, 'Siding'));
  const colorRows = [
    formRoof && { label: 'Roof', value: formRoof.name, hex: formRoof.hex_code ?? null },
    formTrim && { label: 'Trim', value: formTrim.name, hex: formTrim.hex_code ?? null },
    formSiding && { label: 'Siding', value: formSiding.name, hex: formSiding.hex_code ?? null },
    wainscotColor && { label: 'Wainscot', value: wainscotColor.name, hex: wainscotColor.hex_code ?? null },
    rollupDoorColor && { label: 'Roll-up Door', value: rollupDoorColor.name, hex: rollupDoorColor.hex_code ?? null },
  ].filter(Boolean);

  const structuralAddonIds = new Set();
  const structuralAddonLabels = {};
  const structuralAddonByLabel = {};
  for (const mapping of STRUCTURAL_ADDON_MAPPINGS) {
    const match = Object.values(addOnItems).find((item) => {
      // Multi-select fees (Other Fees checkboxes) are listed individually —
      // never matched as a structural row (e.g. "Engineering Plan" is not
      // "Engineer Certified").
      if (item?.multi) return false;
      const feature = findFeatureById(features, item.featureId);
      return matchesStructuralMapping(item, feature, mapping);
    });
    if (match) {
      structuralAddonIds.add(match.featureId);
      structuralAddonLabels[mapping.label] = match.description ?? match.featureName;
      structuralAddonByLabel[mapping.label] = { label: mapping.label, value: match.description ?? match.featureName, price: Number(match.price ?? 0) };
    }
  }

  // Gauge / Brace labels mirrored onto each lean-to section. Fall back to the
  // style profile's structural defaults when no add-on is selected.
  const styleStructureDefaults = getStyleProfile(selectedStyle?.render_key)?.structureDefaults ?? {};
  const gaugeLabel = structuralAddonLabels["Gauge"] ?? styleStructureDefaults.gauge ?? null;
  const braceLabel = structuralAddonLabels["Brace"] ?? styleStructureDefaults.brace ?? null;

  // Structure Details — ordered per the reference estimate.
  const structureItems = [];
  structureItems.push({ label: 'Style', value: styleName });
  structureItems.push({ label: 'Base Price', value: `${width}'×${length}'`, price: Number(basePrice) });
  if (structuralAddonByLabel["Installation Surface"]) structureItems.push(structuralAddonByLabel["Installation Surface"]);
  // Colors are always listed — a part with no pick shows its standard color
  // (formRoof/formTrim/formSiding); only a picked color carries its upcharge.
  if (formRoof) structureItems.push({ label: 'Roof', value: formRoof.name, price: roofColor ? Number(roofColor.upcharge ?? 0) : 0 });
  if (formTrim) structureItems.push({ label: 'Trim Colors', value: formTrim.name, price: trimColor ? Number(trimColor.upcharge ?? 0) : 0 });
  if (roofing) structureItems.push({ label: 'Roof Style', value: roofingLabel, price: Number(roofStyleBasePrice ?? 0) });
  if (roofPitch) structureItems.push({ label: 'Roof Pitch', value: roofPitch, price: Number(roofPitchUpcharge ?? 0) });
  if (roofOverhang) structureItems.push({ label: 'Roof Overhang', value: roofOverhang, price: Number(roofOverhangUpcharge ?? 0) });
  if (structuralAddonByLabel["Trusses"]) structureItems.push(structuralAddonByLabel["Trusses"]);
  if (structuralAddonByLabel["Gauge"]) structureItems.push(structuralAddonByLabel["Gauge"]);
  if (structuralAddonByLabel["Brace"]) structureItems.push(structuralAddonByLabel["Brace"]);
  if (structuralAddonByLabel["Engineer Certified"]) structureItems.push(structuralAddonByLabel["Engineer Certified"]);
  structureItems.push({ label: 'Leg Height', value: legHeightText, price: Number(legHeightPrice ?? 0) });
  // Snow load upcharge — (Base Price + Leg Height) × rate for the delivery
  // ZIP's snow load tier (metal_s_snowload_rate). Only when a rate applies.
  if (snowLoadRatePct) {
    structureItems.push({
      label: 'Snow Load',
      value: snowLoadPsf != null ? `${snowLoadPsf} psf · ${snowLoadRatePct}` : snowLoadRatePct,
      price: Number(snowLoadUpcharge ?? 0),
    });
  }
  if (formSiding) structureItems.push({ label: 'Siding', value: formSiding.name, price: sidingColor ? Number(sidingColor.upcharge ?? 0) : 0 });
  if (wainscotColor) structureItems.push({ label: 'Wainscot', value: wainscotColor.name, price: Number(wainscotColor.upcharge ?? 0) });
  if (rollupDoorColor) structureItems.push({ label: 'Roll-up Door Color', value: rollupDoorColor.name, price: Number(rollupDoorColor.upcharge ?? 0) });
  // Wall panel rows, plus the "Add J-Trim (Sides)" rows — one "<Side> Side
  // J-Trim" row per side lean-to, placed right after that side's wall rows.
  const wallPanelItems = buildWallPanelItems({ panelFeature, panelLocations, panelOptions, customWallRows, wallSelections, width, length, wallMode, wallPanelPrices, sidingStyle });
  structureItems.push(...buildJTrimItems(wallPanelItems, leantos, jTrimSelection));

  // One section per lean-to ("Left Lean", …) with the full lean-to detail rows.
  const leantoSections = buildLeantoSections({
    leantos,
    leantoBasePrices,
    leantoStyles,
    leantoUiOptions,
    leantoRoofPrices,
    leantoPitchPrices,
    leantoConnectionFees,
    gaugeLabel,
    braceLabel,
    certifiedLabel: structuralAddonLabels["Engineer Certified"] ?? null,
    leantoCustomWalls,
    leantoWrap,
  });

  // Gutters & downspouts — gutter run by calculateGutterPricing, downspout
  // price by computeDownspoutPrice (metal_s_feature_option base price).
  // Both rows live in "Structure Details", with Downspouts listed directly
  // below Rain Gutters. $0 gutter line items are never displayed; the downspout
  // item is always listed when downspouts are configured (count > 0) with its
  // own price (a $0 amount renders label-only via hideZeroAmounts).
  const gutterPrice = Number(gutterPricing?.gutterPrice ?? 0);
  const downspoutPrice = Number(gutterPricing?.downspoutPrice ?? 0);
  const safeDownspoutCount = Math.min(10, Math.max(0, Math.trunc(Number(downspoutCount) || 0)));
  if (gutterPrice > 0) {
    structureItems.push({ label: 'Rain Gutters', value: gutterSideLabel ?? undefined, price: gutterPrice });
  }
  if (downspoutPrice > 0 || safeDownspoutCount > 0) {
    structureItems.push({ label: `Downspouts (x${safeDownspoutCount})`, price: downspoutPrice });
  }

  const allDoorWindowItems = [
    ...buildDoorWindowItems(doorWindowSelections, doorWindowItems, headerBarPriceOf),
    ...buildDoorWindowItems(
      storageOpenings
        ? {
            "Storage Outer": storageOpenings.outer || [],
            "Storage Inner": storageOpenings.inner || [],
            "Storage Front End": storageOpenings.front_end || [],
            "Storage Back End": storageOpenings.back_end || [],
            "Storage Left End": storageOpenings.left_end || [],
            "Storage Right End": storageOpenings.right_end || [],
          }
        : null,
      doorWindowItems
    ),
  ];
  const leantoOpeningItems = buildLeantoOpeningItems(leantos, rollupOpenerPrice, rollupSealPriceOf);
  const doorItems = allDoorWindowItems
    .filter((i) => DOOR_WINDOW_DOOR_TYPES.has(i.type.toLowerCase()))
    // Walk doors get a "Hinges: <swing>" row right under them.
    .flatMap((i) => [
      { label: i.name, value: i.wallLabel, price: i.price },
      ...(i.swing ? [{ label: 'Hinges', value: i.swing }] : []),
      // Roll-up doors get a "Corners: <choice>" row.
      ...(i.corners ? [{ label: 'Corners', value: i.corners }] : []),
      ...rollupExtraRows(i.seal, i.opener, rollupOpenerPrice, rollupSealPriceOf({ name: i.name, item_type: i.type, seal: i.seal })),
      ...headerBarRows(i),
    ]);
  const windowItems = allDoorWindowItems
    .filter((i) => DOOR_WINDOW_WINDOW_TYPES.has(i.type.toLowerCase()))
    .flatMap((i) => [{ label: i.name, value: i.wallLabel, price: i.price }, ...headerBarRows(i)]);
  const uncategorizedDoorWindowItems = allDoorWindowItems.filter(
    (i) => !DOOR_WINDOW_DOOR_TYPES.has(i.type.toLowerCase()) && !DOOR_WINDOW_WINDOW_TYPES.has(i.type.toLowerCase())
  );

  const additionalItems = [];
  for (const item of Object.values(addOnItems)) {
    if (structuralAddonIds.has(item.featureId)) continue;
    // Standard (no-charge) Panel Upgrade is the default — not listed.
    if (String(item.featureName ?? "").trim().toLowerCase() === "panel upgrade" && Number(item.price ?? 0) === 0) continue;
    // Checkbox fees (Other Fees, multi: true) list only the fee name, e.g.
    // "Labor Equipment"; other add-ons keep "Feature — option".
    additionalItems.push(item.multi
      ? { label: item.description, price: Number(item.price ?? 0) }
      : { label: item.featureName, value: item.description, price: Number(item.price ?? 0) });
    // Panel Upgrade Scope (no price) right under the Panel Upgrade row.
    if (panelUpgradeScope && String(item.featureName ?? "").trim().toLowerCase() === "panel upgrade") {
      additionalItems.push({ label: "Panel Upgrade Scope", value: panelUpgradeScope });
    }
    // Insulation areas (no price) right under the Insulation Material row.
    if (insulationAreaRows.length && String(item.featureName ?? "").trim().toLowerCase() === "insulation material") {
      additionalItems.push(...insulationAreaRows);
    }
  }
  for (const item of uncategorizedDoorWindowItems) {
    additionalItems.push({ label: item.name, value: item.wallLabel, price: item.price }, ...headerBarRows(item));
  }

  const regionName = selectedRegion?.name;
  if (regionName) structureItems.push({ label: 'Region', value: regionName });

  const safeSubtotal = Math.max(0, Number(subtotal));
  const safeGrandTotal = Math.max(0, Number(grandTotal ?? subtotal));
  const safeRegionAdjustment = Number(regionAdjustment ?? 0);
  const safeCustomDiscount = Math.max(0, Number(customDiscountTotal) || 0);
  const safeCustomTaxable = Math.max(0, Number(customTaxableTotal) || 0);
  const safeCustomNonTaxable = Math.max(0, Number(customNonTaxableTotal) || 0);
  const taxBase = Math.max(0, safeGrandTotal - safeCustomDiscount + safeCustomTaxable);
  const taxAmount = Math.round(taxBase * taxRate * 100) / 100;
  const total = Math.max(0, safeGrandTotal - safeCustomDiscount + safeCustomTaxable + safeCustomNonTaxable) + taxAmount;
  const safeDeposit = Math.max(0, Math.min(Number(deposit) || 0, total));
  const safeDiscount = Math.max(0, Math.min(Number(discount) || 0, safeDeposit));
  const depositDueNow = Math.max(0, safeDeposit - safeDiscount);
  const dueUponDelivery = Math.max(0, total - depositDueNow);

  const storageWallItems = storageWallPrices
    ? [
        ['Right Side', storageWallPrices.rightSide],
        ['Left Side', storageWallPrices.leftSide],
        ['Back End', storageWallPrices.backEnd],
        ['Front End', storageWallPrices.frontEnd],
      ].flatMap(([label, price]) => [
        { label, value: 'Fully Enclosed', price: Number(price ?? 0) },
        { label: `${label} Siding`, value: sidingStyle },
      ])
    : [];

  const sections = [];
  if (structureItems.length) sections.push({ title: 'Structure Details', items: structureItems });
  sections.push(...leantoSections);
  // Center Storage depth — value-only row (no price). Listed first so it shows
  // at the top of the Storage section in the estimate and on the Order Form.
  const storageDepthItems = Number(storageDepthFt) > 0
    ? [{ label: 'Storage Depth', value: `${Number(storageDepthFt)}'` }]
    : [];
  if (storageDepthItems.length || storageWallItems.length) {
    sections.push({ title: 'Storage', items: [...storageDepthItems, ...storageWallItems] });
  }
  if (doorItems.length) sections.push({ title: 'Doors & Ramps', items: doorItems });
  if (windowItems.length) sections.push({ title: 'Windows & Accessories', items: windowItems });
  // Other — one Wraparound Corner row per wrapping lean-to.
  const wrapItems = Object.entries(leantoWrapFees)
    .filter(([side]) => (leantoWrap?.[side]?.corners ?? 0) > 0)
    .map(([side, price]) => ({ label: `${leantoSideLabel(side)} Lean Wraparound Corner`, price: Number(price ?? 0) }));
  if (wrapItems.length) sections.push({ title: 'Other', items: wrapItems });
  if (leantoOpeningItems.length) sections.push({ title: 'Lean-To Openings', items: leantoOpeningItems });
  if (additionalItems.length) sections.push({ title: 'Additional Options', items: additionalItems });
  if (Array.isArray(customAdjustmentLines) && customAdjustmentLines.length) {
    sections.push({ title: 'Custom Adjustments', items: customAdjustmentLines });
  }

  // Lean-tos for the order form floor plan, with the storage depth chosen in
  // Sides & Ends (leantoUiOptions[side].storageDepth) — the raw lean-to rows
  // don't carry it, so the plan would otherwise fall back to the 5' default.
  const orderFormLeantos = (leantos || []).map((lt) => {
    const depth = Number(leantoUiOptions?.[lt?.side_key]?.storageDepth);
    return String(lt?.render_key ?? "").toLowerCase().includes("storage") && depth > 0
      ? { ...lt, storageDepth: depth }
      : lt;
  });

  const orderForm = buildOrderForm({
    params: { selectedStyle, width, length, height, lowSideHeight, zipCode, zipCity, zipStateCode, walls, openings: doorWindowSelections, leantos: orderFormLeantos },
    sections,
    summary: { subtotal: safeSubtotal, grandTotal: safeGrandTotal, regionAdjustment: safeRegionAdjustment, taxRate, taxAmount, total, deposit: safeDeposit, discount: safeDiscount, depositDueNow, dueUponDelivery, customDiscount: safeCustomDiscount, customAdditional: safeCustomTaxable + safeCustomNonTaxable },
    colorRows,
  });

  return {
    title,
    yourPrice: safeGrandTotal,
    disclaimer: 'Final pricing, including pricing adjustments, discounts, delivery, and taxes will be provided with final quote prior to purchase.',
    sections,
    summary: { subtotal: safeSubtotal, grandTotal: safeGrandTotal, regionAdjustment: safeRegionAdjustment, taxRate, taxAmount, total, deposit: safeDeposit, discount: safeDiscount, depositDueNow, dueUponDelivery, customDiscount: safeCustomDiscount, customAdditional: safeCustomTaxable + safeCustomNonTaxable },
    orderForm,
  };
}
