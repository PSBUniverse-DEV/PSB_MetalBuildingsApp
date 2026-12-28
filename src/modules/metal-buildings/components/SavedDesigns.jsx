"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Input, Modal, toastSuccess } from "@/shared/components/ui";
import { formatCurrency } from "../data/metalBuildings.data";
import { deleteDesignAction, listDesignsAction } from "../data/savedDesigns.actions";

const FIELDS = [
  { key: "design_name", label: "Design name *", maxLength: 120 },
  { key: "customer_name", label: "Customer name", maxLength: 120 },
  { key: "customer_email", label: "Email", type: "email", maxLength: 160 },
  { key: "customer_phone", label: "Phone", maxLength: 40 },
  { key: "customer_mobile", label: "Mobile", maxLength: 40 },
  { key: "install_address", label: "Install address", maxLength: 250 },
];

export function formatDesignDate(value) {
  return value ? new Date(value).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "";
}

/** onSave(details, asCopy) resolves to an error message, or null when saved. */
export function SaveDesignModal({ design, defaultName, onHide, onSave }) {
  const [form, setForm] = useState(() => ({
    ...Object.fromEntries([...FIELDS.map((f) => f.key), "notes"].map((key) => [key, design?.[key] ?? ""])),
    design_name: design?.design_name ?? defaultName,
  }));
  const [saving, setSaving] = useState(null); // null | "save" | "copy"
  const [error, setError] = useState(null);
  const change = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const save = async (asCopy) => {
    if (saving) return;
    if (!form.design_name.trim()) { setError("Enter a design name."); return; }
    setSaving(asCopy ? "copy" : "save");
    setError(null);
    const message = await onSave(form, asCopy);
    if (message) { setError(message); setSaving(null); }
  };

  return (
    <Modal
      show
      onHide={() => { if (!saving) onHide(); }}
      title={design ? "Save changes" : "Save design"}
      footer={(
        <>
          <Button variant="secondary" onClick={onHide} disabled={!!saving}>Cancel</Button>
          {design && (
            <Button variant="outline-primary" onClick={() => save(true)} loading={saving === "copy"} disabled={!!saving}>Save as copy</Button>
          )}
          <Button type="submit" form="save-design-form" loading={saving === "save"} disabled={!!saving}>{design ? "Save changes" : "Save"}</Button>
        </>
      )}
    >
      <form id="save-design-form" onSubmit={(e) => { e.preventDefault(); save(false); }}>
        {error && <div className="alert alert-danger py-2 small">{error}</div>}
        {FIELDS.map((f, i) => (
          <div key={f.key} className="mb-2">
            <label className="form-label small mb-1" htmlFor={`design-${f.key}`}>{f.label}</label>
            <Input id={`design-${f.key}`} type={f.type ?? "text"} maxLength={f.maxLength} autoFocus={i === 0}
              value={form[f.key]} onChange={(e) => change(f.key, e.target.value)} />
          </div>
        ))}
        <label className="form-label small mb-1" htmlFor="design-notes">Notes</label>
        <Input id="design-notes" as="textarea" rows={2} maxLength={2000}
          value={form.notes} onChange={(e) => change("notes", e.target.value)} />
      </form>
    </Modal>
  );
}

/** onOpen(designId) resolves to an error message, or null when opened. */
export function OpenDesignModal({ onHide, onOpen, onDeleted }) {
  const [list, setList] = useState(null); // null = loading
  const [showOwner, setShowOwner] = useState(false);
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState(null);
  const [confirmId, setConfirmId] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(() => listDesignsAction()
    .catch(() => ({ ok: false, message: "Could not load the saved designs. Please try again." })), []);

  useEffect(() => {
    let cancelled = false;
    load().then((res) => {
      if (cancelled) return;
      if (!res.ok) setError(res.message);
      setList(res.designs ?? []);
      setShowOwner(!!res.showOwner);
    });
    return () => { cancelled = true; };
  }, [load]);

  const ownerName = (d) => [d.owner?.first_name, d.owner?.last_name].filter(Boolean).join(" ");
  const words = search.trim().toLowerCase();
  const shown = (list ?? []).filter((d) => !words
    || [d.design_name, d.customer_name, d.style_name, d.zip_code, showOwner ? ownerName(d) : ""].join(" ").toLowerCase().includes(words));

  const open = async (id) => {
    setBusyId(id);
    setError(null);
    const message = await onOpen(id);
    if (message) { setError(message); setBusyId(null); }
  };

  const remove = async (id) => {
    setBusyId(id);
    setError(null);
    const res = await deleteDesignAction(id)
      .catch(() => ({ ok: false, message: "Could not delete the design. Please try again." }));
    setBusyId(null);
    setConfirmId(null);
    if (!res.ok) { setError(res.message); return; }
    setList((prev) => prev.filter((d) => d.design_id !== id));
    onDeleted(id);
    toastSuccess("Design deleted.");
  };

  return (
    <Modal show onHide={onHide} title="Saved designs" size="lg" scrollable>
      <p className="text-muted small mb-2">Opening a design replaces the building on screen. Save it first if you want to keep it.</p>
      <Input placeholder="Search by name, customer, style or ZIP" aria-label="Search saved designs"
        value={search} onChange={(e) => setSearch(e.target.value)} className="mb-3" />
      {error && <div className="alert alert-danger py-2 small">{error}</div>}
      {list == null && <div className="text-muted small">Loading…</div>}
      {list != null && !shown.length && !error && (
        <div className="text-muted small">{words ? "No design matches your search." : "No saved designs yet."}</div>
      )}
      {shown.map((d) => (
        <div key={d.design_id} className="d-flex align-items-center justify-content-between gap-3 border rounded-3 p-2 mb-2">
          <div style={{ minWidth: 0 }}>
            <div className="fw-semibold text-truncate">{d.design_name}</div>
            <div className="text-muted small">
              {[d.customer_name, `${d.style_name} ${Number(d.width_ft)}×${Number(d.length_ft)}×${Number(d.height_ft)}`, d.zip_code && `ZIP ${d.zip_code}`].filter(Boolean).join(" · ")}
            </div>
            <div className="text-muted small">
              {[formatCurrency(Number(d.total_amount)), formatDesignDate(d.updated_at), showOwner && ownerName(d)].filter(Boolean).join(" · ")}
            </div>
          </div>
          <div className="d-flex gap-2 flex-shrink-0">
            {confirmId === d.design_id ? (
              <>
                <Button size="sm" variant="secondary" onClick={() => setConfirmId(null)} disabled={busyId != null}>Keep</Button>
                <Button size="sm" variant="danger" onClick={() => remove(d.design_id)} loading={busyId === d.design_id} disabled={busyId != null}>Yes, delete</Button>
              </>
            ) : (
              <>
                <Button size="sm" variant="outline-danger" onClick={() => setConfirmId(d.design_id)} disabled={busyId != null}>Delete</Button>
                <Button size="sm" onClick={() => open(d.design_id)} loading={busyId === d.design_id} disabled={busyId != null}>Open</Button>
              </>
            )}
          </div>
        </div>
      ))}
    </Modal>
  );
}