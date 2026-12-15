"use server";

/**
 * Master Data Config — Color Groups (metal_s_color_group) and Color
 * Categories (metal_s_color_category). Both lists return the same row shape:
 * { id, name, sort, is_active, ... }.
 */

import { getSupabaseAdmin } from "@/core/supabase/admin";
import { loadFeatures } from "./metalBuildings.actions";

const GROUP_TABLE = "metal_s_color_group";
const CATEGORY_TABLE = "metal_s_color_category";
const OPTION_TABLE = "metal_s_color_option";
const SORT_MAX = 32767; // smallint

const sameText = (a, b) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();

function cleanName(value, max) {
  const name = String(value ?? "").trim();
  if (!name) throw new Error("Name is required.");
  if (name.length > max) throw new Error(`Name must be ${max} characters or fewer.`);
  return name;
}

function cleanSort(value) {
  const n = Number(String(value ?? "").trim() || 0);
  if (!Number.isInteger(n) || n < 0 || n > SORT_MAX) throw new Error(`Sort order must be a whole number from 0 to ${SORT_MAX}.`);
  return n;
}

function cleanId(value) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new Error("ID is required.");
  return id;
}

// Colors (hidden ones too) that still point to this group or category.
async function countColors(column, id) {
  const { count, error } = await getSupabaseAdmin()
    .from(OPTION_TABLE).select("color_option_id", { count: "exact", head: true }).eq(column, id);
  if (error) throw new Error(error.message || "Failed to check colors");
  return count ?? 0;
}

// ─── COLOR GROUPS ──────────────────────────────────────────

// Features a color group can belong to (pricing type COLOR).
export async function listColorFeatures() {
  const features = await loadFeatures();
  return features
    .filter((f) => f.pricing_type === "COLOR")
    .map((f) => ({ feature_id: f.feature_id, name: f.name }));
}

export async function listColorGroups() {
  const { data, error } = await getSupabaseAdmin()
    .from(GROUP_TABLE)
    .select("color_group_id, feature_id, name, sort_order, is_active, render_target, metal_s_feature(name)")
    .order("sort_order", { ascending: true, nullsFirst: false })
    .order("color_group_id", { ascending: true });
  if (error) throw new Error(error.message || "Failed to load color groups");
  return (data ?? []).map((r) => ({
    id: r.color_group_id,
    name: r.name ?? "",
    sort: r.sort_order,
    // The simulator only loads is_active = true, so empty counts as inactive.
    is_active: r.is_active === true,
    feature_id: r.feature_id,
    feature_name: r.metal_s_feature?.name ?? "",
    render_target: r.render_target ?? "",
  }));
}

// Names are unique per feature. A 3D part is painted by one active group only.
async function assertGroupFree(row, exceptId = null) {
  const others = (await listColorGroups()).filter((g) => g.id !== exceptId && g.feature_id === row.feature_id);
  const sameName = others.find((g) => sameText(g.name, row.name));
  if (sameName) {
    throw new Error(`A color group named "${sameName.name}" already exists${sameName.is_active ? "." : " (inactive). Enable it instead."}`);
  }
  if (!row.render_target || row.is_active === false) return;
  const samePart = others.find((g) => g.is_active && sameText(g.render_target, row.render_target));
  if (samePart) throw new Error(`"${samePart.name}" already colors that 3D part. Change or disable it first.`);
}

function cleanGroup(values) {
  const featureId = Number(values?.feature_id);
  if (!Number.isInteger(featureId) || featureId <= 0) throw new Error("Feature is required.");
  return {
    feature_id: featureId,
    name: cleanName(values?.name, 50),
    sort_order: cleanSort(values?.sort),
    // The 3D view matches exact codes: "Two Tone" → "two_tone".
    render_target: String(values?.render_target ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_") || null,
  };
}

export async function createColorGroup(values) {
  const row = { ...cleanGroup(values), is_active: true };
  await assertGroupFree(row);
  const { error } = await getSupabaseAdmin().from(GROUP_TABLE).insert(row);
  if (error) throw new Error(error.message || "Failed to add color group");
}

export async function updateColorGroup(groupId, values) {
  const id = cleanId(groupId);
  const row = cleanGroup(values);
  const current = (await listColorGroups()).find((g) => g.id === id);
  if (!current) throw new Error("This color group no longer exists.");
  await assertGroupFree({ ...row, is_active: current.is_active }, id);
  const { error } = await getSupabaseAdmin().from(GROUP_TABLE).update(row).eq("color_group_id", id);
  if (error) throw new Error(error.message || "Failed to update color group");
}

export async function setColorGroupActive(groupId, isActive) {
  const id = cleanId(groupId);
  if (isActive) {
    const current = (await listColorGroups()).find((g) => g.id === id);
    if (!current) throw new Error("This color group no longer exists.");
    await assertGroupFree({ ...current, is_active: true }, id);
  }
  const { error } = await getSupabaseAdmin().from(GROUP_TABLE).update({ is_active: !!isActive }).eq("color_group_id", id);
  if (error) throw new Error(error.message || "Failed to update color group");
}

/** Deletes only when no color belongs to the group. */
export async function deleteColorGroup(groupId) {
  const id = cleanId(groupId);
  const used = await countColors("color_group_id", id);
  if (used > 0) throw new Error(`This group has ${used} color${used === 1 ? "" : "s"} (hidden ones included). Disable it instead.`);
  const { error } = await getSupabaseAdmin().from(GROUP_TABLE).delete().eq("color_group_id", id);
  if (error) throw new Error(error.message || "Failed to delete color group");
}

// ─── COLOR CATEGORIES ──────────────────────────────────────

export async function listColorCategories() {
  const { data, error } = await getSupabaseAdmin()
    .from(CATEGORY_TABLE)
    .select("category_id, category_name, sort, is_active")
    .order("sort", { ascending: true, nullsFirst: false })
    .order("category_id", { ascending: true });
  if (error) throw new Error(error.message || "Failed to load color categories");
  return (data ?? []).map((r) => ({
    id: r.category_id,
    name: r.category_name ?? "",
    sort: r.sort,
    is_active: r.is_active !== false, // empty counts as active
  }));
}

async function assertCategoryFree(name, exceptId = null) {
  const match = (await listColorCategories()).find((c) => c.id !== exceptId && sameText(c.name, name));
  if (match) throw new Error(`A color category named "${match.name}" already exists${match.is_active ? "." : " (inactive). Enable it instead."}`);
}

export async function createColorCategory(values) {
  const row = { category_name: cleanName(values?.name, 80), sort: cleanSort(values?.sort), is_active: true };
  await assertCategoryFree(row.category_name);
  const { error } = await getSupabaseAdmin().from(CATEGORY_TABLE).insert(row);
  if (error) throw new Error(error.message || "Failed to add color category");
}

export async function updateColorCategory(categoryId, values) {
  const id = cleanId(categoryId);
  const row = { category_name: cleanName(values?.name, 80), sort: cleanSort(values?.sort) };
  await assertCategoryFree(row.category_name, id);
  const { error } = await getSupabaseAdmin().from(CATEGORY_TABLE).update(row).eq("category_id", id);
  if (error) throw new Error(error.message || "Failed to update color category");
}

export async function setColorCategoryActive(categoryId, isActive) {
  const id = cleanId(categoryId);
  const { error } = await getSupabaseAdmin().from(CATEGORY_TABLE).update({ is_active: !!isActive }).eq("category_id", id);
  if (error) throw new Error(error.message || "Failed to update color category");
}

/** Deletes only when no color uses the category. */
export async function deleteColorCategory(categoryId) {
  const id = cleanId(categoryId);
  const used = await countColors("category_id", id);
  if (used > 0) throw new Error(`This category is used by ${used} color${used === 1 ? "" : "s"} (hidden ones included). Disable it instead.`);
  const { error } = await getSupabaseAdmin().from(CATEGORY_TABLE).delete().eq("category_id", id);
  if (error) throw new Error(error.message || "Failed to delete color category");
}