"use client";

// Master Data Config → Color Groups and Color Categories.
// Both use the same table and form; `cfg` holds what differs.

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Card, Input, Modal, StatusBadge, TableZ, TABLE_FILTER_TYPES, createFilterConfig, toastError, toastSuccess } from "@/shared/components/ui";
import {
  listColorFeatures,
  listColorGroups,
  createColorGroup,
  updateColorGroup,
  setColorGroupActive,
  deleteColorGroup,
  listColorCategories,
  createColorCategory,
  updateColorCategory,
  setColorCategoryActive,
  deleteColorCategory,
} from "../data/colorSetup.actions";

const STATUS_FILTER = {
  key: "is_active", label: "Status", type: TABLE_FILTER_TYPES.SELECT,
  options: [{ label: "Active", value: "true" }, { label: "Inactive", value: "false" }],
};
const NAME_FILTER = { key: "name", label: "Name", type: TABLE_FILTER_TYPES.TEXT };

const dash = <span className="text-muted">—</span>;
const NAME_COLUMN = { key: "name", label: "Name", width: "30%", sortable: true, render: (r) => r.name || dash };
const SORT_COLUMN = { key: "sort", label: "Sort Order", width: "15%", sortable: true, align: "center", render: (r) => r.sort ?? dash };
const STATUS_COLUMN = {
  key: "is_active", label: "Status", width: "15%", sortable: true, align: "center",
  render: (r) => <StatusBadge status={r.is_active ? "active" : "inactive"} />,
};

const GROUP_CONFIG = {
  title: "Color Groups",
  noun: "Color Group",
  idPrefix: "color-group",
  subtitle: "Parts of the building that get their own color choice in the simulator.",
  nameMax: 50,
  namePlaceholder: "e.g. Roof",
  nameNote: "Default colors of some building styles are matched by this name (Roof, Trim, Siding, Wainscot, Rollup Door). Renaming one removes that default.",
  disableNote: "It will be hidden from the simulator and the Pricing page.",
  columns: [
    NAME_COLUMN,
    { key: "feature_name", label: "Feature", width: "20%", sortable: true, render: (r) => r.feature_name || dash },
    { key: "render_target", label: "3D Part", width: "20%", sortable: true, render: (r) => r.render_target || dash },
    SORT_COLUMN,
    STATUS_COLUMN,
  ],
  filters: createFilterConfig([
    NAME_FILTER,
    { key: "render_target", label: "3D Part", type: TABLE_FILTER_TYPES.TEXT },
    STATUS_FILTER,
  ]),
  hasGroupFields: true,
  list: listColorGroups,
  create: createColorGroup,
  update: updateColorGroup,
  setActive: setColorGroupActive,
  remove: deleteColorGroup,
};

const CATEGORY_CONFIG = {
  title: "Color Categories",
  noun: "Color Category",
  idPrefix: "color-category",
  subtitle: "Sections of colors inside a group, e.g. Standard Colors and Premium Colors.",
  nameMax: 80,
  namePlaceholder: "e.g. Premium Colors",
  nameNote: "",
  disableNote: 'Its colors will show under "Other Colors" in the simulator.',
  columns: [NAME_COLUMN, SORT_COLUMN, STATUS_COLUMN],
  filters: createFilterConfig([NAME_FILTER, STATUS_FILTER]),
  hasGroupFields: false,
  list: listColorCategories,
  create: createColorCategory,
  update: updateColorCategory,
  setActive: setColorCategoryActive,
  remove: deleteColorCategory,
};

function ColorSetupSection({ cfg }) {
  const [rows, setRows] = useState(null); // null = loading
  const [features, setFeatures] = useState([]);
  const [dialog, setDialog] = useState(null); // { mode: "add" | "edit", row }
  const [draft, setDraft] = useState({});
  const [saving, setSaving] = useState(false);
  const setField = (key, value) => setDraft((p) => ({ ...p, [key]: value }));

  const load = useCallback(async () => {
    try {
      const [list, featureList] = await Promise.all([cfg.list(), cfg.hasGroupFields ? listColorFeatures() : []]);
      setRows(list);
      setFeatures(featureList);
    } catch (err) {
      toastError(err?.message || "Failed to load.", cfg.title);
      setRows([]);
    }
  }, [cfg]);
  useEffect(() => { load(); }, [load]);

  const openAdd = () => {
    const nextSort = Math.max(0, ...(rows ?? []).map((r) => Number(r.sort) || 0)) + 1;
    setDraft({ name: "", sort: String(nextSort), feature_id: String(features[0]?.feature_id ?? ""), render_target: "" });
    setDialog({ mode: "add", row: null });
  };
  const openEdit = useCallback((row) => {
    setDraft({
      name: row.name,
      sort: String(row.sort ?? 0),
      feature_id: String(row.feature_id ?? ""),
      render_target: row.render_target ?? "",
    });
    setDialog({ mode: "edit", row });
  }, []);
  const closeDialog = () => { if (!saving) setDialog(null); };

  const submit = async () => {
    const name = draft.name.trim();
    if (!name) { toastError("Name is required.", cfg.title); return; }
    setSaving(true);
    try {
      if (dialog.mode === "edit") await cfg.update(dialog.row.id, draft);
      else await cfg.create(draft);
      toastSuccess(`${name} ${dialog.mode === "edit" ? "updated" : "added"}.`, cfg.title);
      setDialog(null);
      await load();
    } catch (err) {
      toastError(err?.message || "Save failed.", cfg.title);
    } finally {
      setSaving(false);
    }
  };

  const actions = useMemo(() => {
    const run = async (work, message) => {
      try {
        await work();
        toastSuccess(message, cfg.title);
        await load();
      } catch (err) {
        toastError(err?.message || "Action failed.", cfg.title);
      }
    };
    return [
      { key: `edit-${cfg.idPrefix}`, label: "Edit", type: "secondary", icon: "pen", onClick: openEdit },
      {
        key: `enable-${cfg.idPrefix}`, label: "Enable", type: "secondary", icon: "check",
        visible: (r) => !r.is_active,
        onClick: (r) => run(() => cfg.setActive(r.id, true), `${r.name} enabled.`),
      },
      {
        key: `disable-${cfg.idPrefix}`, label: "Disable", type: "secondary", icon: "ban", confirm: true,
        visible: (r) => r.is_active,
        confirmMessage: (r) => `Disable "${r.name}"? ${cfg.disableNote}`,
        onClick: (r) => run(() => cfg.setActive(r.id, false), `${r.name} disabled.`),
      },
      {
        key: `delete-${cfg.idPrefix}`, label: "Delete", type: "danger", icon: "trash",
        confirmMessage: (r) => `Delete "${r.name}"? This cannot be undone.`,
        onClick: (r) => run(() => cfg.remove(r.id), `${r.name} deleted.`),
      },
    ];
  }, [cfg, load, openEdit]);

  // Keep a feature that is no longer in the list selectable while editing.
  const featureChoices = dialog?.row?.feature_id != null && !features.some((f) => f.feature_id === dialog.row.feature_id)
    ? [...features, { feature_id: dialog.row.feature_id, name: dialog.row.feature_name || `Feature ${dialog.row.feature_id}` }]
    : features;
  return (
    <>
      <div className="d-flex align-items-center justify-content-between mb-3 flex-wrap gap-2">
        <h4 className="mb-0">{cfg.title}</h4>
        <Button type="button" size="sm" variant="success" onClick={openAdd} disabled={rows === null}>Add {cfg.noun}</Button>
      </div>
      <div className="row g-3 align-items-start">
        <div className="col-12">
          <Card title={cfg.title} subtitle={cfg.subtitle}>
            <TableZ columns={cfg.columns} data={rows ?? []} rowIdKey="id" actions={actions}
              filterConfig={cfg.filters}
              emptyMessage={rows === null ? "Loading…" : "No records found."} />
          </Card>
        </div>
      </div>

      {dialog ? (
        <Modal show onHide={closeDialog} title={dialog.mode === "edit" ? `Edit ${cfg.noun} — ${dialog.row.name}` : `Add ${cfg.noun}`}>
          <div className="mb-3">
            <label className="form-label small mb-1" htmlFor={`${cfg.idPrefix}-name`}>Name *</label>
            <Input id={`${cfg.idPrefix}-name`} value={draft.name} maxLength={cfg.nameMax} disabled={saving}
              onChange={(e) => setField("name", e.target.value)} placeholder={cfg.namePlaceholder} />
            {cfg.nameNote && dialog.mode === "edit" ? <div className="form-text">{cfg.nameNote}</div> : null}
          </div>
          {cfg.hasGroupFields ? (
            <>
              <div className="mb-3">
                <label className="form-label small mb-1" htmlFor={`${cfg.idPrefix}-feature`}>Feature *</label>
                <select id={`${cfg.idPrefix}-feature`} className="form-select form-select-sm" value={draft.feature_id} disabled={saving}
                  onChange={(e) => setField("feature_id", e.target.value)}>
                  {featureChoices.length === 0 ? <option value="">No color feature found</option> : null}
                  {featureChoices.map((f) => <option key={f.feature_id} value={f.feature_id}>{f.name}</option>)}
                </select>
              </div>
              <div className="mb-3">
                <label className="form-label small mb-1" htmlFor={`${cfg.idPrefix}-target`}>3D Part</label>
                <Input id={`${cfg.idPrefix}-target`} value={draft.render_target} maxLength={50} disabled={saving}
                  onChange={(e) => setField("render_target", e.target.value)} placeholder="e.g. roof" />
                <div className="form-text">
                  The part of the 3D building this group colors: roof, trim, wall, two_tone or rollup_door. Leave empty if it is not shown in 3D.
                </div>
              </div>
            </>
          ) : null}
          <div className="mb-3">
            <label className="form-label small mb-1" htmlFor={`${cfg.idPrefix}-sort`}>Sort Order</label>
            <input id={`${cfg.idPrefix}-sort`} type="number" min="0" step="1" className="form-control form-control-sm" style={{ maxWidth: 120 }}
              value={draft.sort} disabled={saving} onChange={(e) => setField("sort", e.target.value)} />
          </div>
          <div className="d-flex justify-content-end gap-2">
            <Button variant="ghost" size="sm" onClick={closeDialog} disabled={saving}>Cancel</Button>
            <Button variant={dialog.mode === "edit" ? "primary" : "success"} size="sm" loading={saving} disabled={saving} onClick={submit}>
              {dialog.mode === "edit" ? "Save" : "Add"}
            </Button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}

export function ColorGroupsSection() {
  return <ColorSetupSection cfg={GROUP_CONFIG} />;
}

export function ColorCategoriesSection() {
  return <ColorSetupSection cfg={CATEGORY_CONFIG} />;
}