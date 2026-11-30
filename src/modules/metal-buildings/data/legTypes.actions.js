"use server";

/**
 * Master Data Config — Leg Types (public.metal_s_leg_type).
 * Used by Leg Height pricing (metal_m_leg_price_matrix.leg_type_id), so a
 * type that prices still reference cannot be deleted.
 */

import { getSupabaseAdmin } from "@/core/supabase/admin";

const TABLE = "metal_s_leg_type";
const COLS = "leg_type_id, name, description, created_at";
const NAME_MAX = 100;

function clean(values) {
  const name = String(values?.name ?? "").trim();
  const description = String(values?.description ?? "").trim();
  if (!name) throw new Error("Name is required.");
  if (name.length > NAME_MAX) throw new Error(`Name must be ${NAME_MAX} characters or fewer.`);
  return { name, description: description || null };
}

async function assertNameFree(name, exceptId = null) {
  let q = getSupabaseAdmin().from(TABLE).select("leg_type_id").ilike("name", name).limit(1);
  if (exceptId != null) q = q.neq("leg_type_id", exceptId);
  const { data, error } = await q;
  if (error) throw new Error(error.message || "Failed to check name");
  if ((data ?? []).length > 0) throw new Error(`A leg type named "${name}" already exists.`);
}

/** All leg types, by id. */
export async function listLegTypes() {
  const { data, error } = await getSupabaseAdmin().from(TABLE).select(COLS).order("leg_type_id", { ascending: true });
  if (error) throw new Error(error.message || "Failed to load leg types");
  return data ?? [];
}

export async function createLegType(values) {
  const row = clean(values);
  await assertNameFree(row.name);
  const { data, error } = await getSupabaseAdmin().from(TABLE).insert(row).select(COLS).single();
  if (error) throw new Error(error.message || "Failed to add leg type");
  return data;
}

export async function updateLegType(legTypeId, values) {
  const id = Number(legTypeId);
  if (!Number.isFinite(id)) throw new Error("Leg type ID is required.");
  const row = clean(values);
  await assertNameFree(row.name, id);
  const { data, error } = await getSupabaseAdmin().from(TABLE).update(row).eq("leg_type_id", id).select(COLS).single();
  if (error) throw new Error(error.message || "Failed to update leg type");
  return data;
}

/** Deletes only when no Leg Height price uses the type. */
export async function deleteLegType(legTypeId) {
  const id = Number(legTypeId);
  if (!Number.isFinite(id)) throw new Error("Leg type ID is required.");
  const supabase = getSupabaseAdmin();
  const { count, error: refErr } = await supabase
    .from("metal_m_leg_price_matrix").select("leg_matrix_id", { count: "exact", head: true }).eq("leg_type_id", id);
  if (refErr) throw new Error(refErr.message || "Failed to check leg prices");
  if ((count ?? 0) > 0) {
    throw new Error(`This leg type is used by ${count} Leg Height price${count === 1 ? "" : "s"}. Change or remove those prices first.`);
  }
  const { error } = await supabase.from(TABLE).delete().eq("leg_type_id", id);
  if (error) throw new Error(error.message || "Failed to delete leg type");
  return { leg_type_id: id, deleted: true };
}