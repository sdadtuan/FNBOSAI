export type FeatureCode =
  | 'POS'
  | 'INVENTORY'
  | 'FINANCE'
  | 'HRM'
  | 'BUSINESS'
  | 'PROMOTIONS'
  | 'AI_AGENT'
  | 'TABLES_KDS';
export type Features = Partial<Record<FeatureCode, boolean>>;
export type SubscriptionState = 'UNMANAGED' | 'TRIAL' | 'ACTIVE' | 'GRACE' | 'READ_ONLY';

export type SaasMe = {
  tenantStatus: string;
  isPlatform: boolean;
  state: SubscriptionState;
  readOnly: boolean;
  plan: { code: string; name: string } | null;
  subscription: { endAt: string; graceEndsAt: string } | null;
  features: Features;
};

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

const HREF_FEATURES: Array<[string, FeatureCode]> = [
  ['/admin/hrm', 'HRM'],
  ['/admin/finance', 'FINANCE'],
  ['/admin/inventory', 'INVENTORY'],
  ['/admin/kpi', 'BUSINESS'],
  ['/admin/menu-engineering', 'BUSINESS'],
  ['/admin/analytics', 'BUSINESS'],
  ['/admin/promotions', 'PROMOTIONS'],
  ['/admin/ai', 'AI_AGENT'],
  ['/admin/tables', 'TABLES_KDS'],
  ['/admin/kitchen-stations', 'TABLES_KDS'],
  ['/kds', 'TABLES_KDS'],
];

export function featureForHref(href: string): FeatureCode | null {
  for (const [prefix, feature] of HREF_FEATURES) {
    if (href === prefix || href.startsWith(`${prefix}/`)) return feature;
  }
  return null;
}

/** Hidden menus mirror the server-side FEATURE_DISABLED guard; unknown state keeps the menu visible. */
export function isHrefEnabled(href: string, features: Features | null | undefined) {
  if (!features) return true;
  const feature = featureForHref(href);
  return !feature || features[feature] !== false;
}

export function homePath(user: { roleCode: string; isPlatform?: boolean }) {
  if (user.isPlatform && user.roleCode === 'SUPER_ADMIN') return '/super-admin';
  if (user.roleCode === 'CASHIER') return '/pos';
  return '/admin/dashboard';
}

function vnDate(value: string) {
  return new Date(value).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
}

export function subscriptionBanner(me: SaasMe | null | undefined): { tone: 'danger' | 'warn' | 'info'; text: string } | null {
  if (!me || me.isPlatform) return null;
  if (me.tenantStatus !== 'ACTIVE') {
    return { tone: 'danger', text: 'Tài khoản cửa hàng đang bị khoá. Vui lòng liên hệ PTT để được hỗ trợ.' };
  }
  if (me.state === 'READ_ONLY') {
    return {
      tone: 'danger',
      text: 'Thuê bao đã hết hạn quá thời gian ân hạn — hệ thống đang ở chế độ CHỈ XEM. Dữ liệu vẫn được giữ nguyên; vui lòng gia hạn để tiếp tục bán hàng.',
    };
  }
  if (me.state === 'GRACE' && me.subscription) {
    return {
      tone: 'warn',
      text: `Thuê bao đã hết hạn ngày ${vnDate(me.subscription.endAt)}. Đang trong thời gian ân hạn đến ${vnDate(me.subscription.graceEndsAt)}; sau đó hệ thống chuyển sang chỉ xem.`,
    };
  }
  if (me.state === 'TRIAL' && me.subscription) {
    return { tone: 'info', text: `Đang dùng thử gói ${me.plan?.name ?? ''} đến ${vnDate(me.subscription.endAt)}.` };
  }
  return null;
}
