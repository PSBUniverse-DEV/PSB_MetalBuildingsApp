"use server";

import { requireSignedIn, userIdCanOpenPage } from "@/core/auth/pageAccess.server.js";
import { routePathOf } from "@/core/routes.js";
import { getSupabaseAdmin } from "@/core/supabase/admin";
import metalBuildingsModule from "../index.js";
import { findRegionByZipCode } from "./metalBuildings.actions";

// Saved building designs (metal_t_design). A user sees and changes their own
// designs. Users whose role can open Master Data Config see everyone's.

const MASTER_DATA_PAGE = {
  name: metalBuildingsModule.name,
  routes: [{ path: routePathOf(metalBuildingsModule, "MetalMasterDataConfigPage") }],
};
const NOT_FOUND = "This design was not found, or it belongs to another user.";
const LIST_LIMIT = 500;

// ─── Private helpers ───────────────────────────────────────

async function getAccess() {
  const session = await requireSignedIn();
  let seesAll = false;
  try {
    seesAll = await userIdCanOpenPage(session.userId, MASTER_DATA_PAGE);
  } catch (err) {
    console.error("Design access check failed:", err); // own designs only
  }
  return { userId: session.userId, seesAll };
}

// Production hides thrown server messages, so problems are returned instead.
async function answer(work) {
  try {
    return { ok: true, ...(await work()) };
  } catch (err) {
    console.error("Saved design action failed:", err);
    return { ok: false, message: err?.message || "Something went wrong. Please try again." };
  }
}

function text(value) {
  const clean = String(value ?? "").trim();
  return clean === "" ? null : clean;
}

function money(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function designIdOf(value) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new Error(NOT_FOUND);
  return id;
}

function sizeOf(value, label) {
  const size = Number(value);
  if (!Number.isFinite(size) || size <= 0) throw new Error(`The building ${label} is missing.`);
  return size;
}

// ─── Actions ───────────────────────────────────────────────

export async function listDesignsAction() {
  return answer(async () => {
    const { userId, seesAll } = await getAccess();
    let query = getSupabaseAdmin()
      .from("metal_t_design")
      .select("design_id, design_name, customer_name, style_name, width_ft, length_ft, height_ft, zip_code, total_amount, updated_at, created_by, owner:psb_s_user!fk_design_created_by(first_name, last_name)")
      .eq("is_active", true)
      .order("updated_at", { ascending: false })
      .limit(LIST_LIMIT);
    if (!seesAll) query = query.eq("created_by", userId);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return { designs: data ?? [], showOwner: seesAll };
  });
}

/** Every saved design the user may see, for the Saved Designs dashboard. */
export async function loadAllDesignsAction() {
  return answer(async () => {
    const { userId, seesAll } = await getAccess();
    const PAGE_SIZE = 1000; // Supabase returns at most 1,000 rows per request
    const designs = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      let query = getSupabaseAdmin()
        .from("metal_t_design")
        .select("design_id, design_name, customer_name, customer_email, customer_phone, customer_mobile, install_address, notes, city, state_code, zip_code, style_name, width_ft, length_ft, height_ft, subtotal, tax_amount, total_amount, created_at, updated_at, owner:psb_s_user!fk_design_created_by(first_name, last_name)")
        .eq("is_active", true)
        .order("updated_at", { ascending: false })
        .order("design_id", { ascending: false })
        .range(from, from + PAGE_SIZE - 1);
      if (!seesAll) query = query.eq("created_by", userId);
      const { data, error } = await query;
      if (error) throw new Error(error.message);
      designs.push(...(data ?? []));
      if ((data ?? []).length < PAGE_SIZE) break;
    }
    return { designs, showOwner: seesAll };
  });
}

export async function getDesignAction(designId) {
  return answer(async () => {
    const id = designIdOf(designId);
    const { userId, seesAll } = await getAccess();
    let query = getSupabaseAdmin()
      .from("metal_t_design").select("*").eq("design_id", id).eq("is_active", true);
    if (!seesAll) query = query.eq("created_by", userId);
    const { data, error } = await query.maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error(NOT_FOUND);
    return { design: data, zip: await findRegionByZipCode(data.zip_code) };
  });
}

/** No designId: adds a new design. With designId: replaces that design. */
export async function saveDesignAction({ designId = null, details = {}, building = {}, totals = {}, config, estimate } = {}) {
  return answer(async () => {
    const { userId, seesAll } = await getAccess();
    const designName = text(details.design_name);
    if (!designName) throw new Error("Enter a design name.");
    if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error("The design is empty.");
    const now = new Date().toISOString();
    const row = {
      design_name: designName,
      customer_name: text(details.customer_name),
      customer_email: text(details.customer_email),
      customer_phone: text(details.customer_phone),
      customer_mobile: text(details.customer_mobile),
      install_address: text(details.install_address),
      notes: text(details.notes),
      city: text(building.city),
      state_code: text(building.stateCode),
      zip_code: text(building.zipCode),
      style_id: building.styleId ?? null,
      style_name: text(building.styleName) ?? "Building",
      region_id: building.regionId ?? null,
      width_ft: sizeOf(building.width, "width"),
      length_ft: sizeOf(building.length, "length"),
      height_ft: sizeOf(building.height, "height"),
      subtotal: money(totals.subtotal),
      tax_amount: money(totals.tax),
      total_amount: money(totals.total),
      config_version: Number(config.version) || 1,
      config,
      estimate: estimate ?? {},
      updated_by: userId,
      updated_at: now,
    };

    const table = getSupabaseAdmin().from("metal_t_design");
    let query;
    if (designId == null) {
      query = table.insert({ ...row, created_by: userId, created_at: now });
    } else {
      query = table.update(row).eq("design_id", designIdOf(designId)).eq("is_active", true);
      if (!seesAll) query = query.eq("created_by", userId);
    }
    const { data, error } = await query.select("*").maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error(NOT_FOUND);
    return { design: data };
  });
}

/** Hides the design (is_active = false); the row is kept. */
export async function deleteDesignAction(designId) {
  return answer(async () => {
    const id = designIdOf(designId);
    const { userId, seesAll } = await getAccess();
    let query = getSupabaseAdmin()
      .from("metal_t_design")
      .update({ is_active: false, updated_by: userId, updated_at: new Date().toISOString() })
      .eq("design_id", id)
      .eq("is_active", true);
    if (!seesAll) query = query.eq("created_by", userId);
    const { data, error } = await query.select("design_id").maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error(NOT_FOUND);
    return { designId: data.design_id };
  });
}