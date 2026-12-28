"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import AppIcon from "@/shared/components/ui/AppIcon";
import { Button, Card, TableZ, TABLE_FILTER_TYPES, createFilterConfig, toastError, toastSuccess } from "@/shared/components/ui";
import { formatDesignDate } from "../components/SavedDesigns";
import { formatCurrency } from "../data/metalBuildings.data";
import { summarizeDesigns } from "../data/savedDesign.utils";
import { deleteDesignAction, loadAllDesignsAction } from "../data/savedDesigns.actions";

const CONFIGURATOR_PATH = "/metal-buildings";

const fetchDesigns = () => loadAllDesignsAction()
  .catch(() => ({ ok: false, message: "Could not load the designs. Please try again." }));

// Adds the combined text the table searches, sorts and filters on.
function toRow(d) {
  return {
    ...d,
    total_amount: Number(d.total_amount) || 0,
    size: `${Number(d.width_ft)}×${Number(d.length_ft)}×${Number(d.height_ft)}`,
    location: [[d.city, d.state_code].filter(Boolean).join(", "), d.zip_code].filter(Boolean).join(" "),
    owner_name: [d.owner?.first_name, d.owner?.last_name].filter(Boolean).join(" ") || "Unknown",
    updated_day: new Date(d.updated_at).toLocaleDateString("en-CA"), // YYYY-MM-DD, local day
  };
}

const optionsOf = (rows, key) => [...new Set(rows.map((r) => r[key]).filter(Boolean))]
  .sort((a, b) => a.localeCompare(b)).map((value) => ({ label: value, value }));

function Stat({ label, value }) {
  return (
    <div className="col-6 col-lg-3">
      <Card className="h-100">
        <div className="text-muted small">{label}</div>
        <div className="fs-4 fw-bold">{value}</div>
      </Card>
    </div>
  );
}

// Horizontal bars: rows = [{ label, count, detail? }]
function BarList({ rows }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return rows.map((r) => (
    <div key={r.label} className="mb-2">
      <div className="d-flex justify-content-between small">
        <span className="text-truncate">{r.label}</span>
        <span className="text-muted text-nowrap ms-2">{r.count}{r.detail ? ` · ${r.detail}` : ""}</span>
      </div>
      <div className="progress" style={{ height: 8 }} aria-hidden="true">
        <div className="progress-bar" style={{ width: `${(r.count / max) * 100}%`, background: "var(--psb-brand)" }} />
      </div>
    </div>
  ));
}

function DesignDetail({ design }) {
  const items = [
    ["Email", design.customer_email],
    ["Phone", design.customer_phone],
    ["Mobile", design.customer_mobile],
    ["Install address", design.install_address],
    ["Subtotal", formatCurrency(Number(design.subtotal) || 0)],
    ["Tax", formatCurrency(Number(design.tax_amount) || 0)],
    ["Created", formatDesignDate(design.created_at)],
    ["Notes", design.notes],
  ].filter(([, value]) => value);
  return (
    <div className="row g-2 p-2">
      {items.map(([label, value]) => (
        <div key={label} className={label === "Notes" ? "col-12" : "col-6 col-lg-3"}>
          <div className="text-muted small">{label}</div>
          <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{value}</div>
        </div>
      ))}
    </div>
  );
}

export default function DesignsDashboardView() {
  const router = useRouter();
  const [designs, setDesigns] = useState(null); // null = first load
  const [showOwner, setShowOwner] = useState(false);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [expandedId, setExpandedId] = useState(null);

  const showResult = useCallback((res) => {
    if (res.ok) {
      setDesigns(res.designs.map(toRow));
      setShowOwner(res.showOwner);
      setError(null);
    } else {
      setError(res.message);
    }
    setLoading(false);
  }, []);

  useEffect(() => { fetchDesigns().then(showResult); }, [showResult]);

  const refresh = () => { setLoading(true); fetchDesigns().then(showResult); };

  const remove = useCallback(async (row) => {
    setDeleting(true);
    const res = await deleteDesignAction(row.design_id)
      .catch(() => ({ ok: false, message: "Could not delete the design. Please try again." }));
    setDeleting(false);
    if (!res.ok) { toastError(res.message); return; }
    setDesigns((prev) => prev.filter((d) => d.design_id !== row.design_id));
    toastSuccess("Design deleted.");
  }, []);

  const rows = useMemo(() => designs ?? [], [designs]);
  const summary = useMemo(() => summarizeDesigns(rows), [rows]);

  const columns = useMemo(() => [
    { key: "design_name", label: "Design", width: 220, sortable: true, render: (d) => <span className="fw-semibold">{d.design_name}</span> },
    { key: "customer_name", label: "Customer", width: 170, sortable: true, render: (d) => d.customer_name || "—" },
    { key: "style_name", label: "Style", width: 160, sortable: true },
    { key: "size", label: "Size (W×L×H)", width: 130, sortable: true },
    { key: "location", label: "Location", width: 180, sortable: true, render: (d) => d.location || "—" },
    { key: "total_amount", label: "Total", width: 120, sortable: true, align: "right", render: (d) => formatCurrency(d.total_amount) },
    ...(showOwner ? [{ key: "owner_name", label: "Created by", width: 150, sortable: true }] : []),
    { key: "updated_at", label: "Last saved", width: 120, sortable: true, render: (d) => formatDesignDate(d.updated_at) },
  ], [showOwner]);

  const filterConfig = useMemo(() => createFilterConfig([
    { key: "style_name", label: "Style", type: TABLE_FILTER_TYPES.SELECT, options: optionsOf(rows, "style_name") },
    { key: "state_code", label: "State", type: TABLE_FILTER_TYPES.SELECT, options: optionsOf(rows, "state_code") },
    ...(showOwner ? [{ key: "owner_name", label: "Created by", type: TABLE_FILTER_TYPES.SELECT, options: optionsOf(rows, "owner_name") }] : []),
    { key: "updated_day", label: "Last saved", type: TABLE_FILTER_TYPES.DATERANGE },
  ]), [rows, showOwner]);

  const actions = useMemo(() => [
    { key: "open", label: "Open in configurator", type: "secondary", icon: "pen", onClick: (d) => router.push(`${CONFIGURATOR_PATH}?design=${d.design_id}`) },
    {
      key: "delete", label: "Delete", type: "danger", icon: "trash", disabled: () => deleting,
      confirmMessage: (d) => `Delete "${d.design_name}"?`, onClick: remove,
    },
  ], [deleting, remove, router]);

  return (
    <main className="container-fluid py-4 px-3 px-lg-4">
      <div className="d-flex flex-wrap align-items-start justify-content-between gap-2 mb-3">
        <div>
          <h1 className="h3 mb-1">Saved Designs</h1>
          <p className="text-muted mb-0">{showOwner ? "Building designs saved by every user." : "Building designs you have saved."}</p>
        </div>
        <div className="d-flex gap-2">
          <Button variant="secondary" onClick={refresh} loading={loading && designs != null}>Refresh</Button>
          <Button onClick={() => router.push(CONFIGURATOR_PATH)}><AppIcon icon="plus" className="me-1" /> New design</Button>
        </div>
      </div>

      {error && (
        <div className="notice-banner notice-banner-danger mb-3" role="alert">
          <strong className="d-block">Can&apos;t load the designs.</strong>
          <span>{error}</span>
        </div>
      )}

      {designs != null && (
        <div className="row g-3 mb-3">
          <Stat label="Designs" value={summary.count} />
          <Stat label="New this month" value={summary.newThisMonth} />
          <Stat label="Total value" value={formatCurrency(summary.totalValue)} />
          <Stat label="Average value" value={formatCurrency(summary.averageValue)} />
          {summary.count > 0 && (
            <>
              <div className="col-12 col-lg-6">
                <Card title="Designs by style" className="h-100">
                  <BarList rows={summary.byStyle.map((s) => ({ ...s, detail: formatCurrency(s.value) }))} />
                </Card>
              </div>
              <div className="col-12 col-lg-6">
                <Card title="New designs, last 6 months" className="h-100">
                  <BarList rows={summary.byMonth} />
                </Card>
              </div>
            </>
          )}
        </div>
      )}

      {(designs != null || !error) && (
        <Card title="All designs" subtitle="Click a row for contact details and notes.">
          <TableZ
            columns={columns}
            data={rows}
            rowIdKey="design_id"
            actions={actions}
            filterConfig={filterConfig}
            loading={loading}
            selectedRowId={expandedId}
            onRowClick={(d) => setExpandedId((cur) => (cur === d.design_id ? null : d.design_id))}
            renderDetail={(d) => <DesignDetail design={d} />}
            searchPlaceholder="Search by design, customer, style, size or location"
            emptyMessage="No designs found."
            loadingMessage="Loading designs…"
          />
        </Card>
      )}
    </main>
  );
}