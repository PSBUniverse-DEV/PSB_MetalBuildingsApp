/**
 * Modal-style loading panel over the 3D view while the building is loading,
 * changing style or being resized. The building stays visible behind a light
 * backdrop that blocks zoom / rotate; the configuration panel stays usable.
 * The parent must be position: relative.
 */
export default function BuildingLoadingOverlay({ label = "Loading building…" }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="d-flex align-items-center justify-content-center"
      style={{ position: "absolute", inset: 0, zIndex: 35, background: "rgba(0, 0, 0, 0.25)", cursor: "progress", touchAction: "none" }}
    >
      <div
        className="d-flex align-items-center gap-3 bg-white px-4 py-3"
        style={{ borderRadius: 12, boxShadow: "0 8px 28px rgba(0, 0, 0, 0.25)" }}
      >
        <span className="spinner-border spinner-border-sm text-primary" aria-hidden="true" />
        <span className="fw-semibold">{label}</span>
      </div>
    </div>
  );
}