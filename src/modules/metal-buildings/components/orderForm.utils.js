/**
 * orderForm.utils.js
 *
 * Builds the printable Order Form data shape (same shape as SAMPLE_ORDER_FORM)
 * from the configurator's live estimate data.
 *
 * Pure and dependency-free on purpose: `estimateDrawer.utils.buildEstimate`
 * calls this and attaches the result as `estimate.orderForm`. Customer-specific
 * fields (name, address, contact, order #, design link) are collected at print
 * time via OrderFormDetailsModal and merged by EstimateDetailsDrawer.
 */

import { parseOpening } from "../data/openings";
import { isLeanToWithStorage } from "../data/leanToStorage";

export const ORDER_FORM_COMPANY = {
  name: "Premium Steel Buildings, Inc.",
  street: "1810 Troy Avenue",
  cityStateZip: "New Castle, IN 47362",
  phone: "844-387-7246",
  email: "sales@premiumsteelbuildings.com",
  viewOnlineLabel: "View Online",
  viewOnlineUrl: "#",
};

const SIGNATURE_ROWS = [
  { label: "Customer Signature", dateLabel: "Date", rightLabel: "Desired Delivery Date" },
  { label: "Dealer or Manufacturer Signature", dateLabel: "Date", rightLabel: "Delivery Notes" },
];

// Building Images page: 5 rendered views + 1 empty cell (matches the sample form).
const BUILDING_IMAGE_CELLS = [
  { caption: "Perspective View" },
  { caption: "Front" },
  { caption: "Left Side" },
  { caption: "Right Side" },
  { caption: "Back" },
  { caption: "" },
];

// Every symbol the floor plan can draw, in legend order. `when` decides if
// the symbol is on this building (see buildLegendEntries).
const LEGEND_CATALOG = [
  { symbol: "enclosed-wall", label: "Closed Wall", when: (u) => u.closed },
  { symbol: "open-wall", label: "Open Wall", when: (u) => u.open },
  { symbol: "door", label: "Walk-in Door", when: (u) => u.types.has("door") },
  { symbol: "rollup", label: "Roll-up Door", when: (u) => u.types.has("rollup_door") },
  { symbol: "window", label: "Window", when: (u) => u.types.has("window") },
  { symbol: "vent", label: "Vent", when: (u) => u.types.has("vent") },
  { symbol: "frameout", label: "Frame-out", when: (u) => u.types.has("frameout") },
];

/**
 * Legend entries for what is actually on the floor plan: closed / open walls
 * (main + lean-to walls; storage lean-tos are closed) and the opening types
 * parseOpening draws (main walls + lean-to walls, incl. storage partitions).
 */
export function buildLegendEntries({ walls = {}, openings = {}, leantos = [] }) {
  const isClosed = (v) => v === true || v === "enclosed";
  const used = { closed: false, open: false, types: new Set() };
  const mark = (v) => { if (isClosed(v)) used.closed = true; else used.open = true; };
  const addOpenings = (map) => {
    for (const item of Object.values(map || {}).flat()) {
      const p = item ? parseOpening(item) : null;
      if (p?.type) used.types.add(p.type);
    }
  };

  for (const key of ["front", "back", "left", "right"]) mark(walls?.[key]);
  addOpenings(openings);

  for (const lt of leantos || []) {
    if (!lt?.side_key || !(Number(lt?.width_ft) > 0)) continue;
    if (isLeanToWithStorage(lt)) used.closed = true;
    else for (const key of ["outer", "left_end", "right_end"]) mark(lt?.walls?.[key]);
    addOpenings(lt?.openings);
  }

  return LEGEND_CATALOG.filter((e) => e.when(used)).map(({ symbol, label }) => ({ symbol, label }));
}

const FLOOR_PLAN = {
  title: "Floor Plan",
  legendTitle: "SYMBOL LEGEND",
  legendEntries: [
    { symbol: "enclosed-wall", label: "Closed Wall" },
    { symbol: "open-wall", label: "Open Wall" },
    { symbol: "door", label: "Walk-in Door" },
    { symbol: "rollup", label: "Roll-up Door" },
    { symbol: "window", label: "Window" },
  ],
};

// Estimate "Structure Details" rows → Building Info attribute rows.
// [display label, source row label] — source null = taken from elsewhere.
const ATTRIBUTE_ROWS = [
  ["Roof Overhang", "Roof Overhang"],
  ["Roof Style", "Roofing Style"],
  ["Gauge", "Gauge"],
  ["Trusses", "Trusses"],
  ["Brace", "Brace"],
  ["Roof Pitch", "Roof Pitch"],
];

// Estimate "Structure Details" rows → Anchoring & Site Preparation rows.
const ANCHORING_ROWS = ["Installation Surface", "Engineer Certified"];

// Estimate sections rendered as main line items on the order form.
const ITEM_SECTIONS = ["Structure Details", "Storage", "Doors & Ramps", "Windows & Accessories", "Lean-To Openings"];
const ADDITIONAL_FEE_SECTION = "Additional Options";
// Sales Tool → Custom Adjustments (estimate section) → "Adjustments" block.
const ADJUSTMENT_SECTION = "Custom Adjustments";

/**
 * Custom adjustment line → order form row. Keeps the real qty and NEGATIVE
 * amounts (discounts), unlike toOrderItem. Description = the user's text;
 * a Note prints its text with no qty/price.
 */
function toAdjustmentItem(row) {
  if (row?.note) return { label: row?.value ?? "", value: "", qty: "", unitPrice: null, price: null };
  const price = Number(row?.price ?? 0);
  const unit = Number(row?.unitPrice ?? price);
  return {
    label: row?.label ?? "",
    value: "",
    qty: row?.qty ?? 1,
    unitPrice: Number.isFinite(unit) ? unit : null,
    price: Number.isFinite(price) ? price : null,
  };
}

// Lean-to sections ("Left Lean", "Right Lean", …) — one per added lean-to,
// built by estimateDrawer.utils.buildLeantoSections. Anchored on the trailing
// " Lean" so "Lean-To Openings" never matches.
const LEANTO_SECTION_RE = / Lean$/;

export function formatOrderDate(date) {
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/** Estimate row → order form line item (qty 1; "-" when no price, like the sample). */
function toOrderItem(row) {
  const price = Number(row?.price ?? 0);
  return {
    label: row?.label ?? "",
    value: row?.value ?? "",
    qty: 1,
    unitPrice: price > 0 ? price : null,
    price: price > 0 ? price : null,
  };
}

/**
 * Build the order form payload from a live estimate.
 *
 * @param {object} args
 * @param {object} args.params   — subset of buildEstimate params (style, size, zip)
 * @param {Array}  args.sections — estimate sections (from buildEstimate)
 * @param {object} args.summary  — estimate summary (from buildEstimate)
 * @param {Array}  args.colorRows— [{ label, value, hex }] for the Colors column
 */
export function buildOrderForm({ params = {}, sections = [], summary = {}, colorRows = [] }) {
  const { selectedStyle, width, length, height, lowSideHeight = null, zipCode, zipCity, zipStateCode, walls = {}, openings = {}, leantos = [] } = params;

  // Index Structure Details rows by label for the Building Info columns.
  const structureRows = sections.find((s) => s.title === "Structure Details")?.items ?? [];
  const rowByLabel = new Map(structureRows.map((row) => [row.label, row]));

  const attributes = [
    { label: "Style", value: selectedStyle?.name ?? "" },
    ...ATTRIBUTE_ROWS.map(([label, source]) => ({
      label,
      value: rowByLabel.get(source)?.value ?? "",
    })),
  ].filter((row) => row.value);

  const anchoring = ANCHORING_ROWS.map((label) => ({
    label,
    value: rowByLabel.get(label)?.value ?? "",
  })).filter((row) => row.value);

  const items = sections
    .filter((section) => ITEM_SECTIONS.includes(section.title))
    .flatMap((section) => section.items ?? [])
    .filter((row) => row.label !== "Region")
    .map(toOrderItem);

  // One titled block per added lean-to, rendered after the main items. The
  // estimate rows carry a "<Side> Lean " label prefix ("Right Lean Base Price")
  // that is redundant under the section header on the order form, so it is
  // stripped ("Base Price", "Type", …).
  const leantoSections = sections
    .filter((section) => LEANTO_SECTION_RE.test(section.title))
    .map((section) => ({
      title: section.title,
      items: (section.items ?? []).map((row) => {
        const item = toOrderItem(row);
        const prefix = `${section.title} `;
        return item.label.startsWith(prefix) ? { ...item, label: item.label.slice(prefix.length) } : item;
      }),
    }));

  const additionalFeeItems = (sections.find((s) => s.title === ADDITIONAL_FEE_SECTION)?.items ?? []).map(toOrderItem);
  const adjustmentItems = (sections.find((s) => s.title === ADJUSTMENT_SECTION)?.items ?? []).map(toAdjustmentItem);

  const taxRate = Number(summary.taxRate ?? 0);

  return {
    title: "Custom Order",
    orderDate: formatOrderDate(new Date()),
    company: ORDER_FORM_COMPANY,

    // Filled at print time via OrderFormDetailsModal.
    designLink: { label: "Design Link", url: "", hash: "" },

    // City/State/Zip pre-filled from the configurator's ZIP lookup (V1).
    shipTo: {
      name: "",
      orderNumber: "",
      installAddress: "",
      city: zipCity ?? "",
      state: zipStateCode ?? "",
      zipCode: zipCode ?? "",
      email: "",
      phone: "",
      mobile: "",
    },

    buildingInfo: {
      attributes,
      size: {
        width: `${width}'`,
        frameLength: `${length}'`,
        legHeight: lowSideHeight != null && lowSideHeight !== "" ? `${height}'x${lowSideHeight}'` : `${height}'`,
      },
      colors: colorRows,
      anchoring,
    },

    items,
    leantoSections,
    additionalFeeItems,
    adjustmentItems,

    totals: {
      subtotal: Number(summary.subtotal ?? 0),
      taxRate,
      taxLabel: `${(taxRate * 100).toFixed(2)}%`,
      taxAmount: Number(summary.taxAmount ?? 0),
      totalLabel: "Total Order Amount",
      total: Number(summary.total ?? 0),
      remainingDueLabel: "Remaining Due",
      remainingDue: Number(summary.total ?? 0),
    },

    signatures: SIGNATURE_ROWS,
    buildingImages: { title: "Building Images", cells: BUILDING_IMAGE_CELLS },
    // Page 4 — the floor-plan drawing data rendered by FloorPlanSvg.
    floorPlan: {
      ...FLOOR_PLAN,
      // Only the symbols actually drawn on this building's plan.
      legendEntries: buildLegendEntries({ walls, openings, leantos }),
      building: { widthFt: Number(width), lengthFt: Number(length), walls, openings, leantos },
    },
  };
}

/**
 * Generates a placeholder Order # (no orders table exists yet). Editable in the
 * OrderFormDetailsModal — replace with a real order number when persistence lands.
 */
export function generateOrderNumber() {
  return `${Date.now()}${Math.floor(100 + Math.random() * 900)}`;
}
