export const FEATURE_CODES = [
  'POS',
  'INVENTORY',
  'FINANCE',
  'HRM',
  'BUSINESS',
  'PROMOTIONS',
  'AI_AGENT',
  'TABLES_KDS',
] as const;

export type FeatureCode = (typeof FEATURE_CODES)[number];

export const FEATURE_LABELS: Record<FeatureCode, string> = {
  POS: 'Bán hàng POS',
  INVENTORY: 'Kho & định lượng',
  FINANCE: 'Tài chính & P&L',
  HRM: 'Nhân sự',
  BUSINESS: 'Kinh doanh & KPI',
  PROMOTIONS: 'Khuyến mãi',
  AI_AGENT: 'AI Agent',
  TABLES_KDS: 'Sơ đồ bàn & KDS',
};

/** POS is the core of every plan and cannot be switched off. */
export const ALWAYS_ON: FeatureCode[] = ['POS'];

const ROUTE_FEATURES: Array<[RegExp, FeatureCode]> = [
  [/^\/api\/hrm(\/|$)/, 'HRM'],
  [/^\/api\/finance(\/|$)/, 'FINANCE'],
  [/^\/api\/inventory(\/|$)/, 'INVENTORY'],
  // The owner dashboard is part of every plan; it hides KPI/P&L/labor tiles per feature itself.
  [/^\/api\/business\/(?!dashboard(\/|$))/, 'BUSINESS'],
  [/^\/api\/(promotions|vouchers|combos)(\/|$)/, 'PROMOTIONS'],
  [/^\/api\/pos\/orders\/[^/]+\/(voucher|combos)(\/|$)/, 'PROMOTIONS'],
  [/^\/api\/pos\/branches\/[^/]+\/stock-warnings(\/|$)/, 'INVENTORY'],
  [/^\/api\/reports\/inventory(\/|$)/, 'INVENTORY'],
  // Shift cash reconciliation is POS core; P&L and /finance/* stay behind FINANCE.
  [/^\/api\/ai-agent(\/|$)/, 'AI_AGENT'],
  [/^\/api\/tables-kds(\/|$)/, 'TABLES_KDS'],
  [/^\/api\/reports\/kitchen(\/|$)/, 'TABLES_KDS'],
];

/** `/reports/export`: inventory needs INVENTORY; cash export is POS core (no feature gate). */
const EXPORT_TYPE_FEATURES: Record<string, FeatureCode> = { inventory: 'INVENTORY' };

export function featureForPath(path: string, query?: Record<string, unknown>): FeatureCode | null {
  if (/^\/api\/reports\/export\/?$/.test(path)) {
    const type = query?.type;
    return typeof type === 'string' ? EXPORT_TYPE_FEATURES[type] ?? null : null;
  }
  for (const [pattern, feature] of ROUTE_FEATURES) {
    if (pattern.test(path)) return feature;
  }
  return null;
}

export function isFeatureCode(value: string): value is FeatureCode {
  return (FEATURE_CODES as readonly string[]).includes(value);
}

export function normalizeFeatures(raw: unknown): FeatureCode[] {
  if (!Array.isArray(raw)) return [...ALWAYS_ON];
  const set = new Set<FeatureCode>(ALWAYS_ON);
  for (const v of raw) if (typeof v === 'string' && isFeatureCode(v)) set.add(v);
  return FEATURE_CODES.filter((f) => set.has(f));
}
