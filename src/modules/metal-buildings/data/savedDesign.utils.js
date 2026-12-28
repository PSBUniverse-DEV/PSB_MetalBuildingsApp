// Saved designs: the config format version and price refresh on opening.

// Raise this when the config layout changes, and convert older versions in
// openSavedDesign (ConfiguratorViewV1).
export const DESIGN_CONFIG_VERSION = 1;

/** Totals for the Saved Designs dashboard. byMonth = the last 6 months, oldest first. */
export function summarizeDesigns(designs, now = new Date()) {
  const monthKey = (date) => `${date.getFullYear()}-${date.getMonth()}`;
  const months = Array.from({ length: 6 }, (_, i) => new Date(now.getFullYear(), now.getMonth() - 5 + i, 1));
  const monthCounts = new Map(months.map((m) => [monthKey(m), 0]));
  const styles = new Map();
  let totalValue = 0;
  for (const d of designs) {
    const value = Number(d.total_amount) || 0;
    totalValue += value;
    const style = styles.get(d.style_name) ?? { label: d.style_name, count: 0, value: 0 };
    style.count += 1;
    style.value += value;
    styles.set(d.style_name, style);
    const key = monthKey(new Date(d.created_at));
    if (monthCounts.has(key)) monthCounts.set(key, monthCounts.get(key) + 1);
  }
  return {
    count: designs.length,
    totalValue,
    averageValue: designs.length ? totalValue / designs.length : 0,
    newThisMonth: monthCounts.get(monthKey(now)),
    byStyle: [...styles.values()].sort((a, b) => b.count - a.count || b.value - a.value),
    byMonth: months.map((m) => ({
      label: m.toLocaleDateString("en-US", { month: "short", year: "numeric" }),
      count: monthCounts.get(monthKey(m)),
    })),
  };
}

/**
 * Add-ons are saved with the price they had. Give each one today's price.
 * An add-on whose option is gone keeps its saved price. Brackets, anchors, foam
 * and truss bows are not matched here: the configurator re-prices them itself.
 */
export function refreshAddOnPrices(items, { features = [], options = [], rates = [] } = {}) {
  return Object.fromEntries(Object.entries(items ?? {}).map(([key, item]) => {
    if (!item) return [key, item];
    const ofFeature = options.filter((o) => String(o.feature_id) === String(item.featureId));

    // Checkbox lists (Extra Sheets, Other Fees) are stored as "<feature>:<option>".
    const optionKey = key.includes(":") ? key.slice(key.indexOf(":") + 1) : null;
    if (optionKey != null) {
      const option = ofFeature.find((o) => String(o.option_id) === optionKey);
      if (!option) return [key, item];
      const unit = Number(option.price) || 0;
      return [key, item.unitPrice != null
        ? { ...item, unitPrice: unit, price: unit * (item.qty ?? 1) }
        : { ...item, price: unit }];
    }

    // Measured items: "<number> linear ft × $rate/…".
    const feature = features.find((f) => String(f.feature_id) === String(item.featureId));
    if (feature?.pricing_type === "RATE") {
      const rateRow = rates.find((r) => r.feature_id === feature.feature_id);
      const amount = parseFloat(item.description);
      if (!rateRow || !Number.isFinite(amount)) return [key, item];
      const unitLabel = rateRow.unit === "sqft" ? "sq ft" : "linear ft";
      return [key, {
        ...item,
        description: `${amount} ${unitLabel} × $${rateRow.rate}/${unitLabel}`,
        price: amount * Number(rateRow.rate),
      }];
    }

    // One choice per feature, matched by name. Several rows can share a name
    // (size bands): keep the saved price when one of them still has it.
    const sameName = ofFeature.filter((o) => o.name === item.description);
    if (!sameName.length || sameName.some((o) => Number(o.price ?? 0) === Number(item.price))) return [key, item];
    return [key, { ...item, price: Number(sameName[0].price ?? 0) }];
  }));
}