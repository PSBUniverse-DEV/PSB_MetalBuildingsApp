"use server";

import { getSupabaseAdmin } from "@/core/supabase/admin";
import zipcodes from "zipcodes-us";
import { createRegionAction, createZipCodeAction } from "./metalMasterDataConfig.actions.js";
import { findLeantoFeature } from "./metalBuildings.data.js";

// ─── PAGED READS ───────────────────────────────────────────
// Supabase returns at most 1,000 rows per request. fetchAllRows pages a query
// (buildQuery must return a fresh, ordered query each call) until a short
// page; bulkLoadRegionLinks loads a region-link table for many ids in chunks.
// Private helpers (not exported — this is a "use server" file).
const PAGE_SIZE = 1000;
const ID_CHUNK = 100;

async function fetchAllRows(buildQuery) {
  const all = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await buildQuery().range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const rows = data ?? [];
    all.push(...rows);
    if (rows.length < PAGE_SIZE) break;
  }
  return all;
}

/** { [keyColumn value]: region_id[] } for every id, however many links exist. */
async function bulkLoadRegionLinks(table, keyColumn, ids) {
  if (!ids || ids.length === 0) return {};
  const supabase = getSupabaseAdmin();
  const map = {};
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const chunk = ids.slice(i, i + ID_CHUNK);
    const rows = await fetchAllRows(() => supabase
      .from(table)
      .select(`region_id, ${keyColumn}`)
      .in(keyColumn, chunk)
      .order(keyColumn, { ascending: true })
      .order("region_id", { ascending: true }));
    for (const row of rows) {
      const key = row[keyColumn];
      if (!map[key]) map[key] = [];
      map[key].push(row.region_id);
    }
  }
  return map;
}

// ─── STYLES ────────────────────────────────────────────────

export async function loadStyles() {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_s_style")
    .select("*")
    .eq("is_active", true)
    .order("sort_order", { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

// ─── LEG TYPES ─────────────────────────────────────────────

export async function loadLegTypes() {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_s_leg_type")
    .select("*")
    .order("leg_type_id", { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

// ─── FRAMING ───────────────────────────────────────────────

export async function loadFramings() {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_s_framing")
    .select("*")
    .order("id", { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

// ─── STRUCTURE SIZES ──────────────────────────────────────────────
// Distinct structure sizes (style + width x length) used as options in
// the Leg Height pricing editor (from the Base Structure matrix). Each
// option is a style–size combo so the dropdown can render
// "Style Name - Size" (e.g. "A-Frame Vertical - 12 x 20").
export async function loadStructureSizes() {
  const supabase = getSupabaseAdmin();
  const sizes = [];
  const seen = new Set();
  const pageSize = 1000;
  let from = 0;
  for (;;) {
    const { data, error } = await supabase
      .from("metal_m_feature_matrix_price")
      .select("matrix_price_id, width, length, style_id, metal_s_style(name)")
      .eq("feature_id", 1)
      .eq("is_active", true)
      .not("width", "is", null)
      .not("length", "is", null)
      .order("width", { ascending: true })
      .order("length", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) break;
    for (const row of data) {
      const styleName = row.metal_s_style?.name ?? "";
      const key = `${row.style_id ?? "none"}|${row.width}x${row.length}`;
      if (!seen.has(key)) {
        seen.add(key);
        const label = styleName ? `${styleName} - ${row.width} x ${row.length}` : `${row.width} x ${row.length}`;
        sizes.push({ matrix_price_id: row.matrix_price_id, width: row.width, length: row.length, style_id: row.style_id, style_name: styleName, label });
      }
    }
    if (data.length < pageSize) break;
    from += pageSize;
  }
  return sizes;
}

// ─── REGIONS ───────────────────────────────────────────────

export async function loadRegions() {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_s_region")
    .select("*")
    .eq("is_active", true)
    .order("name", { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

// ─── ZIP CODE → REGION LOOKUP ───────────────────────────────

/**
 * Look up a region by a US ZIP code.
 *
 * `metal_s_zip_codes.region_id` is a direct FK → `metal_s_region(region_id)`.
 *
 * Flow:
 *   1. Normalize input to 5 digits → invalid if not possible.
 *   2. metal_s_zip_codes  → { region_id, city, county, metal_s_region(*) }
 *   3. Resolve the linked region (kept only when active).
 *
 * Returns a shape like:
 *   { ok: true, zipCode, regionId, city, county, region }
 *   { ok: false, reason: "invalid" | "not_found" }
 *
 * `region` is a full region row (with `.multiplier`) or null when the
 * linked region is inactive/missing (default pricing multiplier applies).
 */
export async function findRegionByZipCode(zipCode) {
  const supabase = getSupabaseAdmin();
  const digits = String(zipCode ?? "").replace(/\D/g, "").slice(0, 5);

  if (digits.length !== 5) {
    return { ok: false, reason: "invalid" };
  }

  // ZIP → region (embedded via FK join)
  const zipRes = await supabase
    .from("metal_s_zip_codes")
    .select("region_id, city, county, metal_s_region(*)")
    .eq("zip_code", digits)
    .maybeSingle();
  if (zipRes.error) throw new Error(zipRes.error.message);
  if (!zipRes.data) return { ok: false, reason: "not_found" };

  const rawRegion = zipRes.data.metal_s_region ?? null;
  const region = rawRegion && rawRegion.is_active !== false ? rawRegion : null;

  return {
    ok: true,
    zipCode: digits,
    regionId: zipRes.data.region_id ?? null,
    city: zipRes.data.city ?? null,
    county: zipRes.data.county ?? null,
    region,
  };
}

// ─── ZIP DETAILS LOOKUP (external API) ─────────────────────

// Normalize blank lookup values to null so they never reach the form or the
// database as empty strings.
function cleanZipLookupField(value) {
  const text = String(value ?? "").trim();
  return text === "" ? null : text;
}

/**
 * Look up US ZIP code details via the GeoNames postal code API.
 *
 * Runs entirely server-side — the GeoNames username lives in
 * `GEONAMES_USERNAME` (.env.local) and is never exposed to the browser.
 * Used by the configurator's "Add My ZIP Code" modal to pre-fill the add
 * form when a ZIP is missing from `metal_s_zip_codes`.
 *
 * Returns:
 *   { ok: true, details: { zipCode, city, region, county, latitude, longitude, timezone } }
 *   { ok: false, reason: "invalid" | "not_found" | "unavailable" | "not_configured", message }
 *
 * `region` is the state code (adminCode1, e.g. "MI") used to auto-match
 * metal_s_region, and `stateName` the full state name (adminName1, e.g.
 * "Michigan") used to pre-fill the Region field. Timezone comes from a
 * best-effort second GeoNames call (timezoneJSON) and is null when
 * unavailable. When GeoNames can't answer (inactive account, quota, unknown
 * ZIP), falls back to the offline zipcodes-us dataset (city/state/county/
 * coordinates) so the add-ZIP form can still be pre-filled.
 */

// Offline fallback via zipcodes-us (already used by dealer-master-setup) so the
// add-ZIP form can still pre-fill when GeoNames is unavailable. Returns the
// standard details result, or null when the ZIP is unknown offline too.
function lookupZipDetailsOffline(digits) {
  try {
    const offline = zipcodes.find(digits);
    if (offline?.isValid) {
      return {
        ok: true,
        details: {
          zipCode: digits,
          city: cleanZipLookupField(offline.city),
          region: cleanZipLookupField(offline.stateCode),
          stateName: cleanZipLookupField(offline.state),
          county: cleanZipLookupField(offline.county),
          latitude: Number.isFinite(offline.latitude) ? offline.latitude : null,
          longitude: Number.isFinite(offline.longitude) ? offline.longitude : null,
          timezone: null,
        },
      };
    }
  } catch (err) {
    console.error("Offline ZIP lookup failed:", err);
  }
  return null;
}
export async function lookupZipDetailsAction(zipCode) {
  const digits = String(zipCode ?? "").replace(/\D/g, "").slice(0, 5);
  if (digits.length !== 5) {
    return { ok: false, reason: "invalid", message: "Please enter a valid 5-digit ZIP code." };
  }

  const username = String(process.env.GEONAMES_USERNAME ?? "").trim();
  if (!username || username === "your_username_here") {
    return lookupZipDetailsOffline(digits) ?? { ok: false, reason: "not_configured", message: "ZIP lookup service is not configured (missing GEONAMES_USERNAME)." };
  }

  try {
    const res = await fetch(
      `https://secure.geonames.org/postalCodeSearchJSON?postalcode=${digits}&country=US&maxRows=1&username=${encodeURIComponent(username)}`,
      { cache: "no-store" }
    );
    if (!res.ok) {
      return lookupZipDetailsOffline(digits) ?? { ok: false, reason: "unavailable", message: `ZIP lookup failed (${res.status}). Please try again or enter the details manually.` };
    }

    const data = await res.json();
    if (data?.status) {
      // GeoNames error payload: { status: { message, value } } — e.g. invalid
      // username (10) or hourly/daily quota exceeded (19/20).
      return lookupZipDetailsOffline(digits) ?? { ok: false, reason: "unavailable", message: `ZIP lookup unavailable (${data.status.message || "GeoNames error"}). Please try again or enter the details manually.` };
    }
    if (!Array.isArray(data?.postalCodes) || data.postalCodes.length === 0) {
      return lookupZipDetailsOffline(digits) ?? { ok: false, reason: "not_found", message: "ZIP code not found" };
    }

    const place = data.postalCodes[0];
    const latitude = parseFloat(place.lat);
    const longitude = parseFloat(place.lng);
    const lat = Number.isFinite(latitude) ? latitude : null;
    const lng = Number.isFinite(longitude) ? longitude : null;

    // Best-effort timezone lookup (postalCodeSearchJSON has no timezone).
    let timezone = null;
    if (lat != null && lng != null) {
      try {
        const tzRes = await fetch(
          `https://secure.geonames.org/timezoneJSON?lat=${lat}&lng=${lng}&username=${encodeURIComponent(username)}`,
          { cache: "no-store" }
        );
        if (tzRes.ok) {
          const tzData = await tzRes.json();
          timezone = cleanZipLookupField(tzData?.timezone?.timeId);
        }
      } catch (tzErr) {
        console.error("GeoNames timezone lookup failed:", tzErr);
      }
    }

    return {
      ok: true,
      details: {
        zipCode: digits,
        city: cleanZipLookupField(place.placeName),
        region: cleanZipLookupField(place.adminCode1),
        stateName: cleanZipLookupField(place.adminName1),
        county: cleanZipLookupField(place.adminName2),
        latitude: lat,
        longitude: lng,
        timezone,
      },
    };
  } catch (err) {
    console.error("ZIP details lookup failed:", err);
    return lookupZipDetailsOffline(digits) ?? { ok: false, reason: "unavailable", message: "ZIP lookup is unavailable right now. Please try again or enter the details manually." };
  }
}

/**
 * Add a ZIP code that is missing from `metal_s_zip_codes` (configurator flow).
 *
 * Accepts a free-text `region` (e.g. "Michigan" or "MI") from the add-ZIP form
 * and resolves it to a metal_s_region row:
 *   1. Exact name match (case-insensitive) against active regions.
 *   2. State-code match (`state_code` from the lookup, or derived offline
 *      from the ZIP via zipcodes-us).
 *   3. No match → creates a new region (multiplier 1 = default pricing).
 * `region_id` is NOT NULL on metal_s_zip_codes, so every ZIP must resolve one.
 *
 * The insert itself goes through the shared admin write path
 * (`createZipCodeAction` — single insert path for metal_s_zip_codes), then the
 * result is returned in the same shape as `findRegionByZipCode` so callers can
 * accept it directly:
 *   { ok: true, zipCode, regionId, city, county, region }
 *   { ok: false, reason: "invalid" | "not_found" }
 *
 * Validation errors (e.g. "Region is required.") are thrown for the caller to
 * display.
 */
export async function addZipCodeAction(payload) {
  const supabase = getSupabaseAdmin();
  const digits = String(payload?.zip_code ?? "").replace(/\D/g, "").slice(0, 5);
  if (digits.length !== 5) {
    return { ok: false, reason: "invalid", message: "Please enter a valid 5-digit ZIP code." };
  }

  const regionText = String(payload?.region ?? "").trim();
  const offline = zipcodes.find(digits);
  const stateCode =
    String(payload?.state_code ?? "").trim().toUpperCase().slice(0, 5) ||
    String(offline?.stateCode ?? "").trim().toUpperCase().slice(0, 5) ||
    "";
  if (!regionText && !stateCode) {
    throw new Error("Region is required (e.g. the state name).");
  }

  const { data: regionRows, error: regionErr } = await supabase
    .from("metal_s_region")
    .select("*")
    .eq("is_active", true)
    .order("name", { ascending: true });
  if (regionErr) throw new Error(regionErr.message || "Failed to load pricing regions.");

  const lowerText = regionText.toLowerCase();
  const matched =
    (regionText && (regionRows ?? []).find((r) => String(r.name ?? "").trim().toLowerCase() === lowerText)) ||
    (stateCode && (regionRows ?? []).find((r) => String(r.state_code ?? "").trim().toUpperCase() === stateCode)) ||
    null;

  let regionId = matched?.region_id ?? null;
  if (regionId == null) {
    if (!stateCode) {
      throw new Error('Unable to determine the state for this ZIP code. Please enter a region like "Michigan" or "MI".');
    }
    const created = await createRegionAction({
      name: regionText || stateCode,
      state_code: stateCode,
      multiplier: 1,
      is_active: true,
    });
    regionId = created?.region_id ?? null;
    if (regionId == null) throw new Error("Failed to create the pricing region for this ZIP code.");
  }

  await createZipCodeAction({
    zip_code: digits,
    region_id: regionId,
    city: payload?.city ?? null,
    county: payload?.county ?? null,
    latitude: payload?.latitude ?? null,
    longitude: payload?.longitude ?? null,
    timezone: payload?.timezone ?? null,
  });
  return findRegionByZipCode(digits);
}

// ─── FEATURES ──────────────────────────────────────────────

export async function loadPricingTypes() {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_s_pricing_type")
    .select("*")
    .eq("is_active", true)
    .order("sort_order", { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function loadCategories() {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_s_category")
    .select("*")
    .eq("is_active", true)
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function loadFeatures() {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_s_feature")
    .select("*, metal_s_pricing_type(pricing_type_id, code, label), metal_s_category(category_id, name)")
    .eq("is_active", true)
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []).map((f) => ({
    ...f,
    pricing_type: f.metal_s_pricing_type?.code ?? f.pricing_type,
    pricing_type_label: f.metal_s_pricing_type?.label ?? f.pricing_type,
    category_name: f.metal_s_category?.name ?? f.category ?? "—",
  }));
}

export async function createFeature(payload) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_s_feature")
    .insert({
      name: payload.name,
      pricing_type_id: payload.pricing_type_id,
      description: payload.description || null,
      category_id: payload.category_id || null,
      is_required: payload.is_required ?? false,
      sort_order: payload.sort_order ?? 0,
      is_active: payload.is_active ?? true,
    })
    .select("*, metal_s_pricing_type(pricing_type_id, code, label), metal_s_category(category_id, name)")
    .single();
  if (error) throw new Error(error.message);
  return {
    ...data,
    pricing_type: data.metal_s_pricing_type?.code ?? data.pricing_type,
    pricing_type_label: data.metal_s_pricing_type?.label ?? data.pricing_type,
    category_name: data.metal_s_category?.name ?? data.category ?? "—",
  };
}

export async function updateFeature(featureId, updates) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_s_feature")
    .update(updates)
    .eq("feature_id", featureId)
    .select("*, metal_s_pricing_type(pricing_type_id, code, label), metal_s_category(category_id, name)")
    .single();
  if (error) throw new Error(error.message);
  return {
    ...data,
    pricing_type: data.metal_s_pricing_type?.code ?? data.pricing_type,
    pricing_type_label: data.metal_s_pricing_type?.label ?? data.pricing_type,
    category_name: data.metal_s_category?.name ?? data.category ?? "—",
  };
}

export async function deleteFeature(featureId) {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from("metal_s_feature")
    .update({ is_active: false })
    .eq("feature_id", featureId);
  if (error) throw new Error(error.message);
}

// ─── MATRIX PRICES ─────────────────────────────────────────

export async function loadMatrixPrices(featureId) {
  const supabase = getSupabaseAdmin();
  // Paged: a feature can have more than 1,000 price rows.
  const data = await fetchAllRows(() => supabase
    .from("metal_m_feature_matrix_price")
    .select("*, metal_s_style(name), metal_s_framing(framing_name)")
    .eq("feature_id", featureId)
    .eq("is_active", true)
    .order("matrix_price_id", { ascending: true }));
  return (data ?? []).map((row) => ({
    ...row,
    style_name: row.metal_s_style?.name ?? "—",
    framing_name: row.metal_s_framing?.framing_name ?? "—",
  }));
}

export async function upsertMatrixPrice(row) {
  const supabase = getSupabaseAdmin();
  // Columns match public.metal_m_feature_matrix_price. Removed columns
  // (leg_height_price, enclosed_sides_price, enclosed_ends_price) are no
  // longer part of the table and are intentionally not written, even though
  // callers may still send them.
  const payload = {
    style_id: row.style_id,
    width: row.width,
    length: row.length,
    height: row.height,
    width_max: row.width_max,
    length_max: row.length_max,
    roof_stye: row.roof_stye,
    base_price: row.base_price,
    framing: row.framing,
  };
  if (row.matrix_price_id) {
    const { data, error } = await supabase
      .from("metal_m_feature_matrix_price")
      .update({ ...payload, updated_at: new Date().toISOString() })
      .eq("matrix_price_id", row.matrix_price_id)
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return data;
  }
  const { data, error } = await supabase
    .from("metal_m_feature_matrix_price")
    .insert({ feature_id: row.feature_id, ...payload })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function deleteMatrixPrice(matrixPriceId) {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from("metal_m_feature_matrix_price")
    .update({ is_active: false, updated_at: new Date().toISOString() })
    .eq("matrix_price_id", matrixPriceId);
  if (error) throw new Error(error.message);
}

// ─── REGION PRICE MATRIX ────────────────────────────────────

/**
 * Load region mappings for a single matrix price row.
 * Joins metal_s_region for display (name, state_code, multiplier).
 */
export async function loadRegionPriceMatrix(matrixPriceId) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_m_region_price_matrix")
    .select("*, metal_s_region(name, state_code, multiplier)")
    .eq("matrix_price_id", matrixPriceId);
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => ({
    id: row.id,
    region_id: row.region_id,
    matrix_price_id: row.matrix_price_id,
    region_name: row.metal_s_region?.name ?? null,
    state_code: row.metal_s_region?.state_code ?? null,
  }));
}

/**
 * Bulk-load region mappings for multiple matrix price rows.
 * Returns a Map: { matrix_price_id → Set<region_id> }
 */
export async function bulkLoadRegionPriceMatrix(matrixPriceIds) {
  if (!matrixPriceIds || matrixPriceIds.length === 0) return {};
  const supabase = getSupabaseAdmin();
  // Supabase returns at most 1,000 rows per request: query the ids in chunks
  // and page each chunk until a short page, so no region link is dropped.
  const ID_CHUNK = 100;
  const PAGE = 1000;
  const data = [];
  for (let i = 0; i < matrixPriceIds.length; i += ID_CHUNK) {
    const ids = matrixPriceIds.slice(i, i + ID_CHUNK);
    for (let from = 0; ; from += PAGE) {
      const { data: page, error } = await supabase
        .from("metal_m_region_price_matrix")
        .select("id, region_id, matrix_price_id")
        .in("matrix_price_id", ids)
        .order("id", { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) throw new Error(error.message);
      const rows = page ?? [];
      data.push(...rows);
      if (rows.length < PAGE) break;
    }
  }

  const map = {};
  for (const row of data) {
    const key = row.matrix_price_id;
    if (!map[key]) map[key] = [];
    map[key].push(row.region_id);
  }
  return map;
}

export async function insertRegionPriceMatrix(regionId, matrixPriceId) {
  if (!regionId) throw new Error("region_id is required.");
  if (!matrixPriceId) throw new Error("matrix_price_id is required.");

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_m_region_price_matrix")
    .insert({ region_id: regionId, matrix_price_id: matrixPriceId })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function deleteRegionPriceMatrix(regionId, matrixPriceId) {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from("metal_m_region_price_matrix")
    .delete()
    .eq("region_id", regionId)
    .eq("matrix_price_id", matrixPriceId);
  if (error) throw new Error(error.message);
}

// ─── LEG HEIGHT PRICING ────────────────────────────────────
// Rows live in metal_m_leg_price_matrix, scoped by leg type and
// a length range (min_length / max_length). Leg type references metal_s_leg_type.

export async function loadLegHeightPrices(featureId) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_m_leg_price_matrix")
    .select("*")
    .eq("feature_id", featureId)
    .order("min_length", { ascending: true })
    .order("max_length", { ascending: true })
    .order("leg_height", { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function upsertLegHeightPrice(row) {
  const supabase = getSupabaseAdmin();
  const now = new Date().toISOString();
  const payload = {
    feature_id: row.feature_id ?? null,
    leg_type_id: row.leg_type_id,
    leg_height: row.leg_height,
    price: row.price,
    min_length: row.min_length ?? null,
    max_length: row.max_length ?? null,
  };
  if (row.leg_matrix_id) {
    const { data, error } = await supabase
      .from("metal_m_leg_price_matrix")
      .update({ ...payload, modified_at: now })
      .eq("leg_matrix_id", row.leg_matrix_id)
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return data;
  }
  const { data, error } = await supabase
    .from("metal_m_leg_price_matrix")
    .insert({ ...payload, created_at: now, modified_at: now })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function deleteLegHeightPrice(legMatrixId) {
  const supabase = getSupabaseAdmin();
  const { error: linkError } = await supabase
    .from("metal_m_region_legprice_matrix")
    .delete()
    .eq("leg_matrix_id", legMatrixId);
  if (linkError) throw new Error(linkError.message);
  const { error } = await supabase
    .from("metal_m_leg_price_matrix")
    .delete()
    .eq("leg_matrix_id", legMatrixId);
  if (error) throw new Error(error.message);
}

export async function bulkLoadRegionLegPriceMatrix(legMatrixIds) {
  return bulkLoadRegionLinks("metal_m_region_legprice_matrix", "leg_matrix_id", legMatrixIds);
}

export async function insertRegionLegPriceMatrix(regionId, legMatrixId) {
  if (!regionId) throw new Error("region_id is required.");
  if (!legMatrixId) throw new Error("leg_matrix_id is required.");
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_m_region_legprice_matrix")
    .insert({ region_id: regionId, leg_matrix_id: legMatrixId })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function deleteRegionLegPriceMatrix(regionId, legMatrixId) {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from("metal_m_region_legprice_matrix")
    .delete()
    .eq("region_id", regionId)
    .eq("leg_matrix_id", legMatrixId);
  if (error) throw new Error(error.message);
}

// ─── REGION FEATURE OPTION ─────────────────────────────────

/**
 * Bulk-load region mappings for multiple feature option rows.
 * Returns a Map: { option_id → region_id[] }
 */
export async function bulkLoadRegionFeatureOption(optionIds) {
  return bulkLoadRegionLinks("metal_m_region_feature_option", "option_id", optionIds);
}

export async function insertRegionFeatureOption(regionId, optionId) {
  if (!regionId) throw new Error("region_id is required.");
  if (!optionId) throw new Error("option_id is required.");

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_m_region_feature_option")
    .insert({ region_id: regionId, option_id: optionId })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function deleteRegionFeatureOption(regionId, optionId) {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from("metal_m_region_feature_option")
    .delete()
    .eq("region_id", regionId)
    .eq("option_id", optionId);
  if (error) throw new Error(error.message);
}


/**
 * Look up a roof-style base price from the metal_m_feature_matrix_price table.
 *
 * Matches the Roof Style feature by roof_stye (Horizontal/Vertical), width/length
 * ranges, and optional region mappings. Returns the matching row base_price or
 * null if no match.
 */
export async function lookupRoofStyleBasePrice({ roofStyle, width, length, regionId }) {
  const supabase = getSupabaseAdmin();

  // Find the Roof Style feature
  const { data: featureRows, error: featureErr } = await supabase
    .from("metal_s_feature")
    .select("feature_id")
    .ilike("name", "Roof Style")
    .eq("is_active", true)
    .limit(1);
  if (featureErr) throw new Error(featureErr.message);
  const roofStyleFeatureId = featureRows?.[0]?.feature_id;
  if (!roofStyleFeatureId) return null;

  // Build candidate query with range matching
  let query = supabase
    .from("metal_m_feature_matrix_price")
    .select("*, metal_m_region_price_matrix(region_id)")
    .eq("feature_id", roofStyleFeatureId)
    .eq("is_active", true)
    .ilike("roof_stye", roofStyle)
    .lte("width", width)
    .or(`width_max.gte.${width},width_max.is.null`)
    .lte("length", length)
    .or(`length_max.gte.${length},length_max.is.null`);

  const { data: candidates, error } = await query;
  if (error) throw new Error(error.message);

  const rows = candidates ?? [];

  // Prefer rows mapped to the selected region; fall back to rows with no region restrictions
  const regionMapped = rows.filter((r) =>
    (r.metal_m_region_price_matrix ?? []).some((m) => m.region_id === regionId)
  );
  const unrestricted = rows.filter((r) => !(r.metal_m_region_price_matrix ?? []).length);

  const match = regionMapped[0] ?? unrestricted[0] ?? null;
  if (!match) return null;

  return {
    base_price: Number(match.base_price),
    matrix_price_id: match.matrix_price_id,
    source: regionMapped.length ? "region" : "unrestricted",
  };
}

/**
 * Look up a lean-to base structure price from the metal_m_feature_matrix_price
 * table (the "Attached Lean To" feature — the same rows managed by the
 * PricingView lean-to editor: Size, Price, Regions).
 *
 * Matches by the lean-to's Size (width/length/height) and the selected region.
 * Size is the row's width/length/height (exact match; a NULL column on the row
 * matches any dimension — the same convention as lookupMatrixPrice in
 * metalBuildings.data.js). Height is optional; when provided, rows with an
 * exact height match are preferred over NULL-height rows. Region: rows mapped
 * to the region win, rows with no region restrictions ("All regions") are the
 * fallback.
 *
 * Optional:
 *   roofStyle     — "Vertical" | "Horizontal": rows with that roof_stye win,
 *                   then rows with none, then any (each size has one row per
 *                   roof style).
 *   roundUpLength — use the shortest listed length at or above the lean-to's
 *                   (an 18' lean is priced as 20') when no exact row exists.
 *
 * Returns { base_price, matrix_price_id, source } or null if no match.
 */
export async function lookupLeantoBasePrice({ width, length, height, regionId, roofStyle = null, roundUpLength = false }) {
  const supabase = getSupabaseAdmin();

  const safeWidth = Number(width);
  const safeLength = Number(length ?? width);
  const safeHeight = height == null ? null : Number(height);
  if (!Number.isFinite(safeWidth) || !Number.isFinite(safeLength)) return null;
  if (safeHeight != null && !Number.isFinite(safeHeight)) return null;

  // Find the lean-to pricing feature ("Attached Lean To" — matched on name or
  // render_key only; never guesses another feature's rows).
  const { data: featureRows, error: featureErr } = await supabase
    .from("metal_s_feature")
    .select("feature_id, name, render_key")
    .eq("is_active", true);
  if (featureErr) throw new Error(featureErr.message);

  const leantoFeatureId = findLeantoFeature(featureRows)?.feature_id;
  if (!leantoFeatureId) return null;

  // Exact Size matching (width/length/height; NULL row columns match anything)
  // plus the region preference below. The .or() filters are ANDed by PostgREST.
  let query = supabase
    .from("metal_m_feature_matrix_price")
    .select("*, metal_m_region_price_matrix(region_id)")
    .eq("feature_id", leantoFeatureId)
    .eq("is_active", true)
    .or(`width.eq.${safeWidth},width.is.null`)
    .or(roundUpLength ? `length.gte.${safeLength},length.is.null` : `length.eq.${safeLength},length.is.null`);
  if (safeHeight != null) query = query.or(`height.eq.${safeHeight},height.is.null`);
  const { data: candidates, error } = await query;
  if (error) throw new Error(error.message);

  const rows = candidates ?? [];

  // Prefer rows mapped to the selected region; fall back to rows with no region
  // restrictions. Within each bucket an exact height match wins over a
  // NULL-height row.
  const regionMapped = rows.filter((r) =>
    (r.metal_m_region_price_matrix ?? []).some((m) => m.region_id === regionId)
  );
  const unrestricted = rows.filter((r) => !(r.metal_m_region_price_matrix ?? []).length);

  const exactHeight = (r) => safeHeight != null && r.height != null && Number(r.height) === safeHeight;
  const bucket = regionMapped.length ? regionMapped : unrestricted;
  // Roof style: same roof_stye → no roof_stye → any row.
  const wantRoof = String(roofStyle ?? "").trim().toLowerCase();
  const roofOf = (r) => String(r.roof_stye ?? "").trim().toLowerCase();
  const sameRoof = wantRoof ? bucket.filter((r) => roofOf(r) === wantRoof) : [];
  const noRoof = wantRoof ? bucket.filter((r) => !roofOf(r)) : [];
  const roofPool = sameRoof.length ? sameRoof : noRoof.length ? noRoof : bucket;
  // Shortest length at or above the lean-to's (a NULL length matches any).
  const lenOf = (r) => (r.length == null ? safeLength : Number(r.length));
  const shortest = roofPool.length ? Math.min(...roofPool.map(lenOf)) : null;
  const lenPool = roofPool.filter((r) => lenOf(r) === shortest);
  const match = lenPool.find(exactHeight) ?? lenPool[0] ?? null;
  if (!match) return null;

  return {
    base_price: Number(match.base_price),
    matrix_price_id: match.matrix_price_id,
    source: regionMapped.length ? "region" : "unrestricted",
  };
}

/**
 * Look up the per-lean-to connection fee from metal_s_feature_option (the
 * "Connection Fee" feature — the length-bucketed options managed by the
 * PricingView Connection Fee editor: name / Price / Length range / Regions).
 *
 * Matches by the lean-to's Length falling within the option's
 * min_length..max_length range (NULL bounds = unbounded) and the selected
 * region. Region: options mapped to the region win; options with no region
 * restrictions ("All regions") are the fallback.
 *
 * Returns { price, option_id, name, source } or null if no match.
 */
export async function lookupConnectionFee({ length, regionId }) {
  const supabase = getSupabaseAdmin();

  const safeLength = Number(length);
  if (!Number.isFinite(safeLength)) return null;

  // Find the "Connection Fee" feature (name-matched, tolerating "Fees").
  const { data: featureRows, error: featureErr } = await supabase
    .from("metal_s_feature")
    .select("feature_id, name, render_key")
    .eq("is_active", true);
  if (featureErr) throw new Error(featureErr.message);

  const connFeature = (featureRows ?? []).find((f) => {
    const n = String(f.name ?? "").toLowerCase().replace(/\s+/g, " ").trim();
    return n === "connection fee" || n === "connection fees";
  });
  if (!connFeature?.feature_id) return null;

  // Length-range matching (NULL bounds = unbounded) + region join. The two
  // .or() filters are ANDed by PostgREST (same convention as lookupLeantoBasePrice).
  const { data: candidates, error } = await supabase
    .from("metal_s_feature_option")
    .select("*, metal_m_region_feature_option(region_id)")
    .eq("feature_id", connFeature.feature_id)
    .eq("is_active", true)
    .or(`min_length.is.null,min_length.lte.${safeLength}`)
    .or(`max_length.is.null,max_length.gte.${safeLength}`);
  if (error) throw new Error(error.message);

  const rows = candidates ?? [];

  // Prefer rows mapped to the selected region; fall back to rows with no region
  // restrictions ("All regions").
  const regionMapped = rows.filter((r) =>
    (r.metal_m_region_feature_option ?? []).some((m) => m.region_id === regionId)
  );
  const unrestricted = rows.filter((r) => !(r.metal_m_region_feature_option ?? []).length);

  const match = regionMapped[0] ?? unrestricted[0] ?? null;
  if (!match) return null;

  return {
    price: Number(match.price),
    option_id: match.option_id,
    name: match.name,
    source: regionMapped.length ? "region" : "unrestricted",
  };
}

/**
 * Look up the Wraparound Corner fee (per wrapped lean-to corner) from
 * metal_s_feature_option: the "Wraparound Corner" feature's active option.
 * Region: options mapped to the region win; options with no region
 * restrictions ("All regions") are the fallback.
 *
 * Returns { price, option_id, name, source } or null if no match.
 */
export async function lookupWrapCornerFee({ regionId }) {
  const supabase = getSupabaseAdmin();

  const { data: featureRows, error: featureErr } = await supabase
    .from("metal_s_feature")
    .select("feature_id, name, render_key")
    .eq("is_active", true);
  if (featureErr) throw new Error(featureErr.message);

  const clean = (v) => String(v ?? "").toLowerCase().replace(/[^a-z]/g, "");
  const feature = (featureRows ?? []).find((f) => clean(f.name) === "wraparoundcorner" || clean(f.render_key) === "wraparoundcorner");
  if (!feature?.feature_id) return null;

  const { data: candidates, error } = await supabase
    .from("metal_s_feature_option")
    .select("*, metal_m_region_feature_option(region_id)")
    .eq("feature_id", feature.feature_id)
    .eq("is_active", true)
    .order("sort_order", { ascending: true });
  if (error) throw new Error(error.message);

  const rows = candidates ?? [];
  const regionMapped = rows.filter((r) =>
    (r.metal_m_region_feature_option ?? []).some((m) => m.region_id === regionId)
  );
  const unrestricted = rows.filter((r) => !(r.metal_m_region_feature_option ?? []).length);
  const match = regionMapped[0] ?? unrestricted[0] ?? null;
  if (!match) return null;

  return {
    price: Number(match.price),
    option_id: match.option_id,
    name: match.name,
    source: regionMapped.length ? "region" : "unrestricted",
  };
}

/**
 * Look up a region-specific base price from the view.
 *
 * Queries metal_vw_region_feature_price_matrix for matching rows based on
 * region_id, style_id, width, and length.
 * Height is not part of the lookup; when multiple height rows exist,
 * the lowest-height row is used as the base structure price.
 *
 * When `framingId` is passed (a metal_s_framing.id), the row for that
 * framing gauge is preferred. The view does not expose the underlying
 * metal_m_feature_matrix_price.framing column, so the gauge is resolved
 * with one extra query against the base table. Rows are preferred in this
 * order (never zeroing out while gauge pricing is being backfilled):
 *   1. framing === framingId (lowest height first)
 *   2. generic row (framing IS NULL, lowest height first)
 *   3. any other row (lowest height first)
 * Callers that omit `framingId` keep the original lowest-height behavior.
 *
 * Returns { base_price, leg_height_price, enclosed_sides_price,
 *            enclosed_ends_price, region_multiplier, region_name }
 * or null if no matching price.
 */
// roofStyle (optional): "Vertical" | "Horizontal" — the configurator's Roofing
// selection, matched against metal_m_feature_matrix_price.roof_stye. Rows are
// preferred: same roof style → no roof style → any; then the framing tiers.
export async function lookupRegionBasePrice({ featureId, regionId, styleId, width, length, framingId, roofStyle }) {
  const supabase = getSupabaseAdmin();

  // 1. Try region-specific match via the view.
  //    Height is intentionally not a filter; we pick the lowest-height row
  //    as the base structure price and let the separate leg-height price
  //    cover height upgrades.
  const { data: regionMatches, error: regionErr } = await supabase
    .from("metal_vw_region_feature_price_matrix")
    .select("*")
    .eq("region_id", regionId)
    .eq("feature_id", featureId)
    .eq("style_id", styleId)
    .eq("width", width)
    .eq("length", length)
    .eq("price_is_active", true)
    .order("height", { ascending: true });
  if (regionErr) throw new Error(regionErr.message);
  const candidates = regionMatches ?? [];
  if (candidates.length === 0) {
    // No region-specific match found — pricing requires region + style to be configured
    return null;
  }

  // 2. Pick the base row. Candidates are ordered by height ascending, so
  //    `find` resolves to the lowest-height row of each preference tier.
  let regionMatch = candidates[0];
  const matrixIds = candidates.map((r) => r.matrix_price_id).filter((id) => id != null);
  const wantRoof = String(roofStyle ?? "").trim().toLowerCase();
  if ((framingId !== undefined || wantRoof) && matrixIds.length > 0) {
    // The view doesn't expose framing / roof_stye — read them from the base table.
    const { data: extraRows, error: extraErr } = await supabase
      .from("metal_m_feature_matrix_price")
      .select("matrix_price_id, framing, roof_stye")
      .in("matrix_price_id", matrixIds);
    if (extraErr) throw new Error(extraErr.message);
    const extraById = new Map((extraRows ?? []).map((r) => [r.matrix_price_id, r]));
    const rowFraming = (r) => {
      const f = extraById.get(r.matrix_price_id)?.framing;
      return f == null ? null : Number(f);
    };
    const rowRoof = (r) => String(extraById.get(r.matrix_price_id)?.roof_stye ?? "").trim().toLowerCase();

    // Roof Style tier: same roof style → rows with no roof style → all.
    let pool = candidates;
    if (wantRoof) {
      const same = candidates.filter((r) => rowRoof(r) === wantRoof);
      const blank = candidates.filter((r) => rowRoof(r) === "");
      pool = same.length ? same : blank.length ? blank : candidates;
    }

    // Framing tier within the pool (unchanged rules).
    const exact = framingId == null
      ? null
      : pool.find((r) => rowFraming(r) != null && rowFraming(r) === Number(framingId));
    const generic = pool.find((r) => rowFraming(r) == null);
    regionMatch = exact ?? generic ?? pool[0];
  }

  return {
    base_price: regionMatch.base_price,
    leg_height_price: regionMatch.leg_height_price,
    enclosed_sides_price: regionMatch.enclosed_sides_price,
    enclosed_ends_price: regionMatch.enclosed_ends_price,
    region_multiplier: regionMatch.region_multiplier,
    region_name: regionMatch.region_name,
    source: "region",
  };
}

/**
 * Look up a leg-height price from metal_m_leg_price_matrix.
 *
 * Leg-height rows are scoped by leg type and a length range
 * (min_length / max_length), so the lookup matches the building length
 * against each row's range. Queries the base table + region mapping
 * directly — the metal_vw_leg_price_lookup view was built around the old
 * exact-size model and no longer exposes min_length / max_length.
 * Returns { leg_price, leg_matrix_id, leg_type_id, region_multiplier,
 * source } or null when no matching price exists.
 */
export async function lookupLegHeightPrice({ regionId, length, legHeight, legTypeId }) {
  const supabase = getSupabaseAdmin();

  if (legHeight == null || legHeight === "") return null;

  const { data: rows, error } = await supabase
    .from("metal_m_leg_price_matrix")
    .select("leg_matrix_id, leg_type_id, leg_height, price, min_length, max_length, metal_m_region_legprice_matrix(region_id)")
    .eq("leg_height", legHeight);

  if (error) {
    // Surface the exact Supabase error in server logs so we know whether the
    // table is missing, a column name is wrong, RLS is blocking, etc.
     
    console.error("[lookupLegHeightPrice] Supabase error", {
      regionId,
      length,
      legHeight,
      legTypeId,
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint,
    });
    throw new Error(`lookupLegHeightPrice failed: ${error.message} (${error.code})`);
  }

  const len = length != null && length !== "" ? Number(length) : null;
  const rangeSize = (row) => {
    const min = row.min_length != null ? Number(row.min_length) : Number.NEGATIVE_INFINITY;
    const max = row.max_length != null ? Number(row.max_length) : Number.POSITIVE_INFINITY;
    return max - min;
  };
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

  // Candidate matching:
  //   1. leg_height already filtered in the query; leg_type_id when provided.
  //   2. Region scoping: only rows mapped to the selected region.
  //   3. The building length must fall inside the row's min/max length range
  //      (null bounds are unbounded so length-only rows still match).
  const candidates = (rows ?? []).filter((row) => {
    if (legTypeId != null && Number(row.leg_type_id) !== Number(legTypeId)) return false;
    const mapped = row.metal_m_region_legprice_matrix ?? [];
    if (!mapped.some((m) => Number(m.region_id) === Number(regionId))) return false;
    if (len != null && Number.isFinite(len)) {
      const min = row.min_length != null ? Number(row.min_length) : null;
      const max = row.max_length != null ? Number(row.max_length) : null;
      if (min != null && len < min) return false;
      if (max != null && len > max) return false;
    }
    return true;
  });
  if (candidates.length === 0) return null;

  // Deterministic pick: narrowest matching length range first, then the
  // lowest leg_type_id / leg_matrix_id, so overlapping ranges always resolve
  // the same way.
  candidates.sort((a, b) =>
    cmp(rangeSize(a), rangeSize(b)) ||
    cmp(Number(a.leg_type_id ?? 0), Number(b.leg_type_id ?? 0)) ||
    cmp(Number(a.leg_matrix_id ?? 0), Number(b.leg_matrix_id ?? 0))
  );
  const match = candidates[0];

  // Region multiplier is informational — the configurator applies the region
  // multiplier client-side; kept for the return contract.
  const { data: region } = await supabase
    .from("metal_s_region")
    .select("multiplier, name")
    .eq("region_id", regionId)
    .eq("is_active", true)
    .maybeSingle();

  return {
    leg_price: Number(match.price ?? 0),
    leg_matrix_id: match.leg_matrix_id,
    leg_type_id: match.leg_type_id,
    region_multiplier: region?.multiplier ?? null,
    source: "region",
  };
}

// ─── PANEL LOCATIONS ───────────────────────────────────────

export async function loadPanelLocations(featureId) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_s_panel_location")
    .select("*")
    .eq("feature_id", featureId)
    .eq("is_active", true)
    .order("sort_order", { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function upsertPanelLocation(row) {
  const supabase = getSupabaseAdmin();
  if (row.location_id) {
    const { data, error } = await supabase
      .from("metal_s_panel_location")
      .update({ name: row.name, location_type: row.location_type, sort_order: row.sort_order ?? 0 })
      .eq("location_id", row.location_id)
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return data;
  }
  const { data, error } = await supabase
    .from("metal_s_panel_location")
    .insert({ feature_id: row.feature_id, name: row.name, location_type: row.location_type, sort_order: row.sort_order ?? 0 })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

// ─── PANEL OPTIONS ─────────────────────────────────────────

export async function loadPanelOptions(featureId) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_s_panel_option")
    .select("*")
    .eq("feature_id", featureId)
    .eq("is_active", true)
    .order("sort_order", { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function upsertPanelOption(row) {
  const supabase = getSupabaseAdmin();
  if (row.option_id) {
    const payload = { name: row.name, price_per_foot: row.price_per_foot, location_type: row.location_type };
    if (row.sort_order !== undefined) payload.sort_order = row.sort_order;
    const { data, error } = await supabase
      .from("metal_s_panel_option")
      .update(payload)
      .eq("option_id", row.option_id)
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return data;
  }
  const { data, error } = await supabase
    .from("metal_s_panel_option")
    .insert({ feature_id: row.feature_id, location_type: row.location_type, name: row.name, price_per_foot: row.price_per_foot, sort_order: row.sort_order ?? 0 })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function deletePanelOption(optionId) {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from("metal_s_panel_option")
    .update({ is_active: false })
    .eq("option_id", optionId);
  if (error) throw new Error(error.message);
}

// ─── PANEL PRICING ─────────────────────────────────────────
// Matrix pricing for the "Sides & Ends" feature: each row maps a
// panel type + width + length to a price, and can be linked to regions
// via metal_m_region_panelprice_matrix.

export async function loadPanelTypes() {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_s_panel_type")
    .select("*")
    .order("panel_type_id", { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function loadPanelPricing(featureid) {
  const supabase = getSupabaseAdmin();
  // Paged: Supabase returns at most 1,000 rows per request, and this feature
  // has more (end + side walls), so later panel types were cut off.
  // panel_pricing_id last keeps the order stable across pages.
  const data = await fetchAllRows(() => supabase
    .from("metal_m_panel_pricing")
    .select("*, metal_s_panel_type(panel_name, location_type)")
    .eq("feature_id", featureid)
    .order("panel_type_id", { ascending: true })
    .order("width", { ascending: true })
    .order("max_width", { ascending: true })
    .order("height", { ascending: true })
    .order("panel_pricing_id", { ascending: true }));
  return (data ?? []).map((row) => ({
    ...row,
    panel_type_name: row.metal_s_panel_type?.panel_name ?? "—",
  }));
}

export async function upsertPanelPricing(row) {
  const supabase = getSupabaseAdmin();
  const payload = {
    feature_id: row.feature_id,
    panel_type_id: row.panel_type_id,
    width: row.width,
    max_width: row.max_width,
    height: row.height,
    price: row.price,
    siding_style: row.siding_style,
    option_name: row.option_name,
    panel_location_type: row.panel_location_type || null,
  };
  if (row.panel_pricing_id) {
    const { data, error } = await supabase
      .from("metal_m_panel_pricing")
      .update(payload)
      .eq("panel_pricing_id", row.panel_pricing_id)
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return data;
  }
  const { data, error } = await supabase
    .from("metal_m_panel_pricing")
    .insert(payload)
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function deletePanelPricing(panelPricingId) {
  const supabase = getSupabaseAdmin();
  const { error: linkError } = await supabase
    .from("metal_m_region_panelprice_matrix")
    .delete()
    .eq("panel_pricing_id", panelPricingId);
  if (linkError) throw new Error(linkError.message);
  const { error } = await supabase
    .from("metal_m_panel_pricing")
    .delete()
    .eq("panel_pricing_id", panelPricingId);
  if (error) throw new Error(error.message);
}

export async function bulkLoadRegionPanelPriceMatrix(panelPricingIds) {
  return bulkLoadRegionLinks("metal_m_region_panelprice_matrix", "panel_pricing_id", panelPricingIds);
}

export async function insertRegionPanelPriceMatrix(regionId, panelPricingId) {
  if (!regionId) throw new Error("region_id is required.");
  if (!panelPricingId) throw new Error("panel_pricing_id is required.");
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_m_region_panelprice_matrix")
    .insert({ region_id: regionId, panel_pricing_id: panelPricingId })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function deleteRegionPanelPriceMatrix(regionId, panelPricingId) {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from("metal_m_region_panelprice_matrix")
    .delete()
    .eq("region_id", regionId)
    .eq("panel_pricing_id", panelPricingId);
  if (error) throw new Error(error.message);
}

// ─── RATES ─────────────────────────────────────────────────

export async function loadRates(featureId) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_m_feature_rate")
    .select("*")
    .eq("feature_id", featureId)
    .eq("is_active", true)
    .order("rate_id", { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function upsertRate(row) {
  const supabase = getSupabaseAdmin();
  if (row.rate_id) {
    const { data, error } = await supabase
      .from("metal_m_feature_rate")
      .update({ rate: row.rate, unit: row.unit })
      .eq("rate_id", row.rate_id)
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return data;
  }
  const { data, error } = await supabase
    .from("metal_m_feature_rate")
    .insert({ feature_id: row.feature_id, rate: row.rate, unit: row.unit })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function deleteRate(rateId) {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from("metal_m_feature_rate")
    .update({ is_active: false })
    .eq("rate_id", rateId);
  if (error) throw new Error(error.message);
}

// ─── SNOW LOAD UPCHARGE RATES ──────────────────────────────
// public.metal_s_snowload_rate — upcharge rate per building-width range.
// Soft delete (is_active = false) like the rest of this file; a NULL
// is_active counts as active.

const SNOW_ACTIVE_FILTER = "is_active.is.null,is_active.eq.true";

function snowInt(value, label) {
  if (value === "" || value === null || value === undefined) return null;
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`${label} must be a number`);
  return Math.trunc(n);
}

function normalizeSnowLoadRow(row) {
  const minWidth = snowInt(row.min_width, "Min width");
  const maxWidth = snowInt(row.max_width, "Max width");
  const sort = snowInt(row.sort, "Sort");
  const rate =
    row.upcharge_rate === "" || row.upcharge_rate === null || row.upcharge_rate === undefined
      ? NaN
      : Number(row.upcharge_rate);
  const snowLoad =
    row.snow_load === "" || row.snow_load === null || row.snow_load === undefined
      ? null
      : Number(row.snow_load);
  if (minWidth === null || minWidth < 0) throw new Error("Min width is required");
  if (maxWidth !== null && maxWidth < minWidth) {
    throw new Error("Max width must be greater than or equal to min width");
  }
  if (!Number.isFinite(rate) || rate < 0) throw new Error("Upcharge rate is required");
  if (snowLoad !== null && (!Number.isFinite(snowLoad) || snowLoad < 0)) {
    throw new Error("Snow load must be a number");
  }
  return { min_width: minWidth, max_width: maxWidth, upcharge_rate: rate, snow_load: snowLoad, sort };
}

async function fetchSnowLoadRows(supabase) {
  const { data, error } = await supabase
    .from("metal_s_snowload_rate")
    .select("*")
    .or(SNOW_ACTIVE_FILTER)
    .order("sort", { ascending: true, nullsFirst: false })
    .order("min_width", { ascending: true, nullsFirst: true })
    .order("id", { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function loadSnowLoadRates() {
  const supabase = getSupabaseAdmin();
  return fetchSnowLoadRows(supabase);
}

export async function createSnowLoadRate(row) {
  const supabase = getSupabaseAdmin();
  const clean = normalizeSnowLoadRow(row);
  const existing = await fetchSnowLoadRows(supabase);
  if (clean.sort === null) {
    clean.sort = existing.reduce((m, r) => Math.max(m, r.sort ?? 0), 0) + 1;
  }
  const { data, error } = await supabase
    .from("metal_s_snowload_rate")
    .insert({ ...clean, is_active: true })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function updateSnowLoadRate(id, row) {
  const supabase = getSupabaseAdmin();
  const clean = normalizeSnowLoadRow(row);
  if (clean.sort === null) delete clean.sort; // keep the stored sort
  const { data, error } = await supabase
    .from("metal_s_snowload_rate")
    .update(clean)
    .eq("id", id)
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function deleteSnowLoadRate(id) {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from("metal_s_snowload_rate")
    .update({ is_active: false })
    .eq("id", id);
  if (error) throw new Error(error.message);
}

/**
 * Snow load upcharge rate for a building width + the delivery ZIP's snow load
 * (metal_s_snowload_rate).
 *
 * Width: a row matches when min_width <= width <= max_width — an empty
 * max_width means "and over", an empty min_width means 0 (same ranges the
 * Pricing editor shows).
 * Snow load ("at or above" tiers — each row's snow_load starts a band):
 * among the width matches, the row with the LARGEST snow_load that is <=
 * the ZIP's snow load wins (rows 50/60/…/100 → ZIP 55 uses the 50 row,
 * ZIP 60 the 60 row, ZIP 120 the 100 row). A load below the lowest tier →
 * not found (no upcharge). Ties keep the first in sort order. Rows without
 * a rate or a snow_load are skipped. No ZIP snow load → not found. Active
 * rows only (fetchSnowLoadRows).
 *
 * Returns:
 *   { ok: true, found: true, id, rate, snowLoad, minWidth, maxWidth }
 *   { ok: true, found: false, reason?: "no_snow_load" }
 *   { ok: false, reason: "invalid" }
 */
export async function findSnowLoadRateByWidth(width, snowLoad) {
  const w = Number(width);
  if (!Number.isFinite(w) || w <= 0) return { ok: false, reason: "invalid" };
  const load = snowLoad === null || snowLoad === undefined || snowLoad === "" ? NaN : Number(snowLoad);
  if (!Number.isFinite(load) || load < 0) return { ok: true, found: false, reason: "no_snow_load" };

  const supabase = getSupabaseAdmin();
  const rows = await fetchSnowLoadRows(supabase);
  let row = null;
  for (const r of rows) {
    if (r.upcharge_rate === null || r.upcharge_rate === undefined) continue;
    if (r.snow_load === null || r.snow_load === undefined) continue;
    const min = r.min_width === null || r.min_width === undefined ? 0 : Number(r.min_width);
    const max = r.max_width === null || r.max_width === undefined ? Infinity : Number(r.max_width);
    if (w < min || w > max) continue;
    const tier = Number(r.snow_load);
    // Band starts at `tier`: it applies only when the ZIP load has reached it.
    if (!Number.isFinite(tier) || tier > load) continue;
    // Highest band start that the load has reached wins (55 → 50, not 60).
    if (!row || tier > Number(row.snow_load)) row = r;
  }
  if (!row) return { ok: true, found: false };
  return {
    ok: true,
    found: true,
    id: row.id,
    rate: Number(row.upcharge_rate),
    snowLoad: row.snow_load === null || row.snow_load === undefined ? null : Number(row.snow_load),
    minWidth: row.min_width ?? null,
    maxWidth: row.max_width ?? null,
  };
}

// ─── SNOW LOAD BY ZIP ──────────────────────────────────────
// public.metal_s_snowload_data — snow load (psf) per ZIP code. zip_code is a
// bigint (leading zeros dropped), so lookups compare Number(digits). There is
// no unique key on zip_code: the newest row (highest id) with a value wins.

function snowLoadZipDigits(zipCode) {
  const digits = String(zipCode ?? "").replace(/\D/g, "").slice(0, 5);
  return digits.length === 5 ? digits : null;
}

/**
 * Look up the snow load for a delivery ZIP.
 *
 * Returns:
 *   { ok: true, found: true, id, snowLoad }
 *   { ok: true, found: false }
 *   { ok: false, reason: "invalid" }
 */
export async function findSnowLoadByZipCode(zipCode) {
  const digits = snowLoadZipDigits(zipCode);
  if (!digits) return { ok: false, reason: "invalid" };

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_s_snowload_data")
    .select("id, snow_load")
    .eq("zip_code", Number(digits))
    .not("snow_load", "is", null)
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return { ok: true, found: false };
  return { ok: true, found: true, id: data.id, snowLoad: Number(data.snow_load) };
}

/**
 * Save a snow load entered in the configurator for a ZIP with no row yet.
 * Latitude/longitude come from the offline ZIP dataset when it knows the ZIP.
 *
 * Returns:
 *   { ok: true, id, snowLoad }
 *   { ok: false, message }
 */
export async function addSnowLoadForZipCode(zipCode, snowLoad) {
  const digits = snowLoadZipDigits(zipCode);
  if (!digits) return { ok: false, message: "Please enter a valid 5-digit ZIP code." };

  const value = Number(snowLoad);
  if (snowLoad === "" || snowLoad === null || snowLoad === undefined || !Number.isFinite(value) || value < 0) {
    return { ok: false, message: "Snow load must be a number of 0 or more." };
  }

  const offline = lookupZipDetailsOffline(digits);
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_s_snowload_data")
    .insert({
      zip_code: Number(digits),
      latitude: offline?.details?.latitude ?? null,
      longitude: offline?.details?.longitude ?? null,
      snow_load: value,
    })
    .select("id, snow_load")
    .single();
  if (error) throw new Error(error.message);
  return { ok: true, id: data.id, snowLoad: Number(data.snow_load) };
}

// ─── FIXED OPTIONS ─────────────────────────────────────────

export async function loadOptions(featureId) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_s_feature_option")
    .select("*")
    .eq("feature_id", featureId)
    .eq("is_active", true)
    .order("sort_order", { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function upsertOption(row) {
  const supabase = getSupabaseAdmin();
  if (row.option_id) {
    const payload = {};
    if (row.name !== undefined) payload.name = row.name;
    if (row.price !== undefined) payload.price = row.price;
    if (row.multiplier !== undefined) payload.multiplier = row.multiplier;
    if (row.sort_order !== undefined) payload.sort_order = row.sort_order;
    if (row.min_width !== undefined) payload.min_width = row.min_width;
    if (row.max_width !== undefined) payload.max_width = row.max_width;
    if (row.min_length !== undefined) payload.min_length = row.min_length;
    if (row.max_length !== undefined) payload.max_length = row.max_length;
    if (row.min_height !== undefined) payload.min_height = row.min_height;
    if (row.max_height !== undefined) payload.max_height = row.max_height;
    if (row.wall_location !== undefined) payload.wall_location = row.wall_location;
    const { data, error } = await supabase
      .from("metal_s_feature_option")
      .update(payload)
      .eq("option_id", row.option_id)
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return data;
  }
  const { data, error } = await supabase
    .from("metal_s_feature_option")
    .insert({
      feature_id: row.feature_id,
      name: row.name,
      price: row.price ?? 0,
      sort_order: row.sort_order ?? 0,
      multiplier: row.multiplier ?? null,
      min_width: row.min_width ?? null,
      max_width: row.max_width ?? null,
      min_length: row.min_length ?? null,
      max_length: row.max_length ?? null,
      min_height: row.min_height ?? null,
      max_height: row.max_height ?? null,
      ...(row.wall_location !== undefined ? { wall_location: row.wall_location } : {}),
    })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function deleteOption(optionId) {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from("metal_s_feature_option")
    .update({ is_active: false })
    .eq("option_id", optionId);
  if (error) throw new Error(error.message);
}

// ─── CONFIGURATOR (load all active features + pricing) ─────

export async function loadConfiguratorData() {
  const supabase = getSupabaseAdmin();

  // Load styles, regions, and features in parallel
  const [stylesRes, regionsRes, featuresRes, framingRes] = await Promise.all([
    supabase.from("metal_s_style").select("*").eq("is_active", true).order("sort_order", { ascending: true }),
    supabase.from("metal_s_region").select("*").eq("is_active", true).order("name", { ascending: true }),
    supabase.from("metal_s_feature").select("*, metal_s_pricing_type(pricing_type_id, code, label), metal_s_category(category_id, name)").eq("is_active", true).order("sort_order", { ascending: true }),
    supabase.from("metal_s_framing").select("*").order("id", { ascending: true }),
  ]);

  if (stylesRes.error) throw new Error(stylesRes.error.message);
  if (regionsRes.error) throw new Error(regionsRes.error.message);
  if (featuresRes.error) throw new Error(featuresRes.error.message);
  if (framingRes.error) throw new Error(framingRes.error.message);

  const features = (featuresRes.data ?? []).map((f) => ({
    ...f,
    pricing_type: f.metal_s_pricing_type?.code ?? null,
    category: f.metal_s_category?.name ?? null,
  }));
  const featureIds = features.map((f) => f.feature_id);
  if (featureIds.length === 0) return { styles: stylesRes.data ?? [], regions: regionsRes.data ?? [], features: [], matrixPrices: [], legHeightPrices: [], panelLocations: [], panelOptions: [], rates: [], options: [], framings: framingRes.data ?? [] };

  const [matrixRes, panelLocRes, panelOptRes, rateRes, optionRes, doorWindowRes, colorGroupRes, colorOptionRes, leantoStylesRes, leantoSidesRes, leantoPricesRes, leantoCompatRes, styleDefaultsRes, legHeightRes, panelPricingRes, panelTypesRes, panelPriceRegionRes] = await Promise.all([
    // Paged: more than 1,000 matrix price rows (Width/Length lists come from these).
    fetchAllRows(() => supabase.from("metal_m_feature_matrix_price").select("*").in("feature_id", featureIds).eq("is_active", true)
      .order("matrix_price_id", { ascending: true }))
      .then((data) => ({ data, error: null }), (error) => ({ data: null, error })),
    supabase.from("metal_s_panel_location").select("*").in("feature_id", featureIds).eq("is_active", true).order("sort_order", { ascending: true }),
    supabase.from("metal_s_panel_option").select("*").in("feature_id", featureIds).eq("is_active", true).order("sort_order", { ascending: true }),
    supabase.from("metal_m_feature_rate").select("*").in("feature_id", featureIds).eq("is_active", true),
    // Paged: Supabase caps one response at 1,000 rows and there are many size-band options.
    (async () => {
      const PAGE = 1000;
      const all = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase.from("metal_s_feature_option").select("*, metal_m_region_feature_option(region_id)")
          .in("feature_id", featureIds).eq("is_active", true)
          .order("sort_order", { ascending: true }).order("option_id", { ascending: true })
          .range(from, from + PAGE - 1);
        if (error) return { data: null, error };
        all.push(...(data ?? []));
        if ((data ?? []).length < PAGE) break;
      }
      return { data: all, error: null };
    })(),
    supabase.from("metal_s_door_window_item").select("*").eq("is_active", true).order("sort_order", { ascending: true }),
    supabase.from("metal_s_color_group").select("*").in("feature_id", featureIds).eq("is_active", true).order("sort_order", { ascending: true }),
    supabase.from("metal_s_color_option").select("*").eq("is_active", true).order("sort_order", { ascending: true }).order("color_option_id", { ascending: true }),
    supabase.from("metal_s_leanto_style").select("*").eq("is_active", true).order("sort_order", { ascending: true }),
    supabase.from("metal_s_leanto_side").select("*").eq("is_active", true).order("sort_order", { ascending: true }),
    supabase.from("metal_m_leanto_price").select("*").eq("is_active", true),
    supabase.from("metal_m_leanto_style_compat").select("*").eq("is_active", true),
    supabase.from("metal_s_style_default").select("*").eq("is_active", true),
    // Paged (more than 1,000 rows possible); leg_matrix_id last keeps paging stable.
    fetchAllRows(() => supabase.from("metal_m_leg_price_matrix").select("leg_matrix_id, leg_height, price, leg_type_id, min_length, max_length").order("min_length", { ascending: true }).order("max_length", { ascending: true }).order("leg_height", { ascending: true }).order("leg_matrix_id", { ascending: true }))
      .then((data) => ({ data, error: null }), (error) => ({ data: null, error })),
    // Paged (more than 1,000 rows possible); panel_pricing_id last keeps paging stable.
    fetchAllRows(() => supabase.from("metal_m_panel_pricing").select("*, metal_s_panel_type(panel_name, location_type)").or(`feature_id.is.null,feature_id.in.(${featureIds.join(",")})`).order("panel_type_id", { ascending: true }).order("width", { ascending: true }).order("max_width", { ascending: true }).order("height", { ascending: true }).order("panel_pricing_id", { ascending: true }))
      .then((data) => ({ data, error: null }), (error) => ({ data: null, error })),
    supabase.from("metal_s_panel_type").select("*").order("panel_type_id", { ascending: true }),
    // Paged: every wall-panel region link (more than 1,000 rows possible).
    fetchAllRows(() => supabase.from("metal_m_region_panelprice_matrix").select("region_id, panel_pricing_id")
      .order("panel_pricing_id", { ascending: true }).order("region_id", { ascending: true }))
      .then((data) => ({ data, error: null })),
  ]);

  if (matrixRes.error) throw new Error(matrixRes.error.message);
  if (panelLocRes.error) throw new Error(panelLocRes.error.message);
  if (panelOptRes.error) throw new Error(panelOptRes.error.message);
  if (rateRes.error) throw new Error(rateRes.error.message);
  if (optionRes.error) throw new Error(optionRes.error.message);
  if (doorWindowRes.error) throw new Error(doorWindowRes.error.message);
  if (colorGroupRes.error) throw new Error(colorGroupRes.error.message);
  if (colorOptionRes.error) throw new Error(colorOptionRes.error.message);
  if (leantoStylesRes.error) throw new Error(leantoStylesRes.error.message);
  if (leantoSidesRes.error) throw new Error(leantoSidesRes.error.message);
  if (leantoPricesRes.error) throw new Error(leantoPricesRes.error.message);
  if (leantoCompatRes.error) throw new Error(leantoCompatRes.error.message);
  if (styleDefaultsRes.error) throw new Error(styleDefaultsRes.error.message);
  if (legHeightRes.error) throw new Error(legHeightRes.error.message);
  if (panelPricingRes.error) throw new Error(panelPricingRes.error.message);
  if (panelTypesRes.error) throw new Error(panelTypesRes.error.message);
  if (panelPriceRegionRes.error) throw new Error(panelPriceRegionRes.error.message);

  // Region mappings for Per Item rows (metal_s_door_window_item). An item with
  // no mapping is the default price for every region.
  // Paged: every door/window/bracket/anchor region link.
  const regionDoorWindowRes = {
    data: await fetchAllRows(() => supabase.from("metal_m_region_door_window").select("region_id, item_id")
      .order("item_id", { ascending: true }).order("region_id", { ascending: true })),
    error: null,
  };

  // Sales Tool → Custom Adjustments types (metal_s_custom_adjustment). Non-fatal:
  // an error (e.g. table not created yet) just leaves the list empty.
  const customAdjustmentRes = await supabase
    .from("metal_s_custom_adjustment")
    .select("id, option_name, option_desctiption, sort, is_active")
    .or("is_active.is.null,is_active.eq.true")
    .order("sort", { ascending: true, nullsFirst: false })
    .order("option_name", { ascending: true });

  // Color categories for the Colors tab. Non-fatal: an error (e.g. table not
  // created yet) just leaves the colors without category sections.
  const colorCategoryRes = await supabase
    .from("metal_s_color_category")
    .select("category_id, category_name, sort")
    .or("is_active.is.null,is_active.eq.true")
    .order("sort", { ascending: true, nullsFirst: false })
    .order("category_id", { ascending: true });

  return {
    styles: stylesRes.data ?? [],
    regions: regionsRes.data ?? [],
    features: features,
    framings: framingRes.data ?? [],
    matrixPrices: matrixRes.data ?? [],
    panelLocations: panelLocRes.data ?? [],
    panelOptions: panelOptRes.data ?? [],
    rates: rateRes.data ?? [],
    options: optionRes.data ?? [],
    doorWindowItems: doorWindowRes.data ?? [],
    regionDoorWindow: regionDoorWindowRes.data ?? [],
    customAdjustmentTypes: customAdjustmentRes.error ? [] : (customAdjustmentRes.data ?? []),
    colorGroups: colorGroupRes.data ?? [],
    colorOptions: colorOptionRes.data ?? [],
    colorCategories: colorCategoryRes.error ? [] : (colorCategoryRes.data ?? []),
    leantoStyles: leantoStylesRes.data ?? [],
    leantoSides: leantoSidesRes.data ?? [],
    leantoPrices: leantoPricesRes.data ?? [],
    leantoCompat: leantoCompatRes.data ?? [],
    styleDefaults: styleDefaultsRes.data ?? [],
    legHeightPrices: (legHeightRes.data ?? []).map((r) => ({
      leg_matrix_id: r.leg_matrix_id,
      leg_height: r.leg_height,
      leg_type_id: r.leg_type_id,
      price: r.price,
      min_length: r.min_length,
      max_length: r.max_length,
    })),
    panelPricing: panelPricingRes.data ?? [],
    panelTypes: panelTypesRes.data ?? [],
    panelPriceRegions: (panelPriceRegionRes.data ?? []).reduce((acc, row) => {
      const key = String(row.panel_pricing_id);
      if (!acc[key]) acc[key] = [];
      acc[key].push(row.region_id);
      return acc;
    }, {}),
  };
}

// ─── COLOR GROUPS ──────────────────────────────────────────

export async function loadColorGroups(featureId) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_s_color_group")
    .select("*")
    .eq("feature_id", featureId)
    .eq("is_active", true)
    .order("sort_order", { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function upsertColorGroup(row) {
  const supabase = getSupabaseAdmin();
  if (row.color_group_id) {
    const { data, error } = await supabase
      .from("metal_s_color_group")
      .update({ name: row.name, sort_order: row.sort_order ?? 0 })
      .eq("color_group_id", row.color_group_id)
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return data;
  }
  const { data, error } = await supabase
    .from("metal_s_color_group")
    .insert({ feature_id: row.feature_id, name: row.name, sort_order: row.sort_order ?? 0 })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function deleteColorGroup(colorGroupId) {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from("metal_s_color_group")
    .update({ is_active: false })
    .eq("color_group_id", colorGroupId);
  if (error) throw new Error(error.message);
}

// ─── COLOR OPTIONS ─────────────────────────────────────────

// All color categories, inactive ones included, so colors that already use
// an inactive category still show it.
export async function loadColorCategories() {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_s_color_category")
    .select("category_id, category_name, sort, is_active")
    .order("sort", { ascending: true, nullsFirst: false })
    .order("category_id", { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function loadColorOptions(colorGroupId) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_s_color_option")
    .select("*")
    .eq("color_group_id", colorGroupId)
    .eq("is_active", true)
    .order("sort_order", { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function upsertColorOption(row) {
  const supabase = getSupabaseAdmin();
  if (row.color_option_id) {
    const { data, error } = await supabase
      .from("metal_s_color_option")
      .update({ name: row.name, hex_code: row.hex_code, upcharge: row.upcharge, sort_order: row.sort_order ?? 0, category_id: row.category_id ?? null })
      .eq("color_option_id", row.color_option_id)
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return data;
  }
  const { data, error } = await supabase
    .from("metal_s_color_option")
    .insert({ color_group_id: row.color_group_id, name: row.name, hex_code: row.hex_code, upcharge: row.upcharge ?? 0, sort_order: row.sort_order ?? 0, category_id: row.category_id ?? null })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function deleteColorOption(colorOptionId) {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from("metal_s_color_option")
    .update({ is_active: false })
    .eq("color_option_id", colorOptionId);
  if (error) throw new Error(error.message);
}

// ─── LEAN-TO STYLES ────────────────────────────────────────

export async function loadLeantoStyles() {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_s_leanto_style")
    .select("*")
    .eq("is_active", true)
    .order("sort_order", { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function upsertLeantoStyle(row) {
  const supabase = getSupabaseAdmin();
  if (row.leanto_style_id) {
    const { data, error } = await supabase
      .from("metal_s_leanto_style")
      .update({ name: row.name, description: row.description, render_key: row.render_key, default_slope: row.default_slope, sort_order: row.sort_order ?? 0 })
      .eq("leanto_style_id", row.leanto_style_id)
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return data;
  }
  const { data, error } = await supabase
    .from("metal_s_leanto_style")
    .insert({ name: row.name, description: row.description, render_key: row.render_key, default_slope: row.default_slope, sort_order: row.sort_order ?? 0 })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function deleteLeantoStyle(leantoStyleId) {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from("metal_s_leanto_style")
    .update({ is_active: false })
    .eq("leanto_style_id", leantoStyleId);
  if (error) throw new Error(error.message);
}

// ─── LEAN-TO SIDES ─────────────────────────────────────────

export async function loadLeantoSides() {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_s_leanto_side")
    .select("*")
    .eq("is_active", true)
    .order("sort_order", { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

// ─── LEAN-TO MATRIX PRICING ────────────────────────────────

export async function loadLeantoPrices(leantoStyleId) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_m_leanto_price")
    .select("*")
    .eq("leanto_style_id", leantoStyleId)
    .eq("is_active", true);
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function upsertLeantoPrice(row) {
  const supabase = getSupabaseAdmin();
  if (row.leanto_price_id) {
    const { data, error } = await supabase
      .from("metal_m_leanto_price")
      .update({ leanto_style_id: row.leanto_style_id, style_id: row.style_id, width_ft: row.width_ft, height_ft: row.height_ft, length_ft: row.length_ft, price: row.price })
      .eq("leanto_price_id", row.leanto_price_id)
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return data;
  }
  const { data, error } = await supabase
    .from("metal_m_leanto_price")
    .insert({ leanto_style_id: row.leanto_style_id, style_id: row.style_id, width_ft: row.width_ft, height_ft: row.height_ft, length_ft: row.length_ft, price: row.price })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function deleteLeantoPrice(leantoPriceId) {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from("metal_m_leanto_price")
    .update({ is_active: false })
    .eq("leanto_price_id", leantoPriceId);
  if (error) throw new Error(error.message);
}

// ─── LEAN-TO STYLE COMPATIBILITY ───────────────────────────

export async function loadLeantoCompat(leantoStyleId) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_m_leanto_style_compat")
    .select("*")
    .eq("leanto_style_id", leantoStyleId)
    .eq("is_active", true);
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function upsertLeantoCompat(row) {
  const supabase = getSupabaseAdmin();
  if (row.compat_id) {
    const { data, error } = await supabase
      .from("metal_m_leanto_style_compat")
      .update({ leanto_style_id: row.leanto_style_id, style_id: row.style_id, is_active: row.is_active ?? true })
      .eq("compat_id", row.compat_id)
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return data;
  }
  const { data, error } = await supabase
    .from("metal_m_leanto_style_compat")
    .insert({ leanto_style_id: row.leanto_style_id, style_id: row.style_id })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function deleteLeantoCompat(compatId) {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from("metal_m_leanto_style_compat")
    .update({ is_active: false })
    .eq("compat_id", compatId);
  if (error) throw new Error(error.message);
}

// ─── DOOR / WINDOW ITEMS ───────────────────────────────────

export async function loadDoorWindowItems(featureId) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_s_door_window_item")
    .select("*")
    .eq("feature_id", featureId)
    .eq("is_active", true)
    .order("sort_order", { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function loadDoorWindowItemsByType(itemType) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_s_door_window_item")
    .select("*")
    .eq("item_type", itemType)
    .eq("is_active", true)
    .order("sort_order", { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function upsertDoorWindowItem(row) {
  const supabase = getSupabaseAdmin();
  const payload = {
    feature_id: row.feature_id,
    name: row.name,
    item_type: row.item_type,
    price: row.price,
    description: row.description ?? null,
    sort_order: row.sort_order ?? 0,
  };
  if (row.item_id) {
    const { data, error } = await supabase
      .from("metal_s_door_window_item")
      .update(payload)
      .eq("item_id", row.item_id)
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return data;
  }
  const { data, error } = await supabase
    .from("metal_s_door_window_item")
    .insert(payload)
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function deleteDoorWindowItem(itemId) {
  const supabase = getSupabaseAdmin();
  const { error: linkError } = await supabase
    .from("metal_m_region_door_window")
    .delete()
    .eq("item_id", itemId);
  if (linkError) throw new Error(linkError.message);
  const { error } = await supabase
    .from("metal_s_door_window_item")
    .update({ is_active: false })
    .eq("item_id", itemId);
  if (error) throw new Error(error.message);
}

// ─── REGION DOOR / WINDOW ──────────────────────────────────

export async function bulkLoadRegionDoorWindow(itemIds) {
  return bulkLoadRegionLinks("metal_m_region_door_window", "item_id", itemIds);
}

export async function insertRegionDoorWindow(regionId, itemId) {
  if (!regionId) throw new Error("region_id is required.");
  if (!itemId) throw new Error("item_id is required.");
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("metal_m_region_door_window")
    .insert({ region_id: regionId, item_id: itemId })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function deleteRegionDoorWindow(regionId, itemId) {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from("metal_m_region_door_window")
    .delete()
    .eq("region_id", regionId)
    .eq("item_id", itemId);
  if (error) throw new Error(error.message);
}
