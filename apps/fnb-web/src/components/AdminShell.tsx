'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { api, clearSession, getUser, SessionUser } from '@/lib/api';
import { homePath, isHrefEnabled, SaasMe, subscriptionBanner } from '@/lib/entitlements';

// A module store rather than context: pages render <AdminShell> as a child, so they sit outside any provider it renders.
let saasState: SaasMe | null = null;
const saasListeners = new Set<() => void>();

function publishSaas(next: SaasMe | null) {
  saasState = next;
  saasListeners.forEach((listener) => listener());
}

/** Subscription/entitlement state of the current tenant (null until loaded). */
export function useSaas() {
  return useSyncExternalStore(
    (listener) => {
      saasListeners.add(listener);
      return () => {
        saasListeners.delete(listener);
      };
    },
    () => saasState,
    () => null,
  );
}

const NAV = [
  { href: '/admin/dashboard', label: 'Tổng quan', c1: '#00C896', c2: '#7C3AED' },
  { href: '/admin/kpi', label: 'KPI', c1: '#FF3D7F', c2: '#FF6B4A' },
  { href: '/admin/menu-engineering', label: 'Menu Eng.', c1: '#FFB800', c2: '#FF7A00' },
  { href: '/admin/analytics', label: 'Phân tích', c1: '#0EA5E9', c2: '#7C3AED' },
  { href: '/admin/ai', label: 'Trợ lý AI', c1: '#7C3AED', c2: '#00C896' },
  { href: '/admin/tables', label: 'Sơ đồ bàn', c1: '#F97316', c2: '#FACC15' },
  { href: '/kds', label: 'KDS', c1: '#DC2626', c2: '#F97316' },
  { href: '/admin/promotions', label: 'Khuyến mãi', c1: '#E11D48', c2: '#FFB800' },
  { href: '/admin/branches', label: 'Chi nhánh', c1: '#00C896', c2: '#0EA5E9' },
  { href: '/admin/employees', label: 'Nhân viên', c1: '#7C3AED', c2: '#C026D3' },
  { href: '/admin/hrm/profiles', label: 'Hồ sơ NS', c1: '#7C3AED', c2: '#A78BFA' },
  { href: '/admin/hrm/roster', label: 'Lịch ca', c1: '#0EA5E9', c2: '#22D3EE' },
  { href: '/admin/hrm/timesheets', label: 'Bảng công', c1: '#F59E0B', c2: '#FBBF24' },
  { href: '/admin/hrm/pay-rules', label: 'Cấu hình lương', c1: '#DB2777', c2: '#F472B6' },
  { href: '/admin/hrm/payroll', label: 'Bảng lương', c1: '#E11D48', c2: '#FB7185' },
  { href: '/admin/hrm/labor-cost', label: 'Labor Cost', c1: '#059669', c2: '#34D399' },
  { href: '/admin/menu', label: 'Thực đơn', c1: '#FF6B4A', c2: '#FFB800' },
  { href: '/admin/menu-io', label: 'Nhập/Xuất menu', c1: '#16A34A', c2: '#0EA5E9' },
  { href: '/admin/options', label: 'Tuỳ chọn', c1: '#FF3D7F', c2: '#FF6B4A' },
  { href: '/admin/printers', label: 'Máy in', c1: '#2563EB', c2: '#06B6D4' },
  { href: '/admin/devices', label: 'Thiết bị', c1: '#0F766E', c2: '#14B8A6' },
  { href: '/admin/inventory', label: 'Kho', c1: '#16A34A', c2: '#84CC16' },
  { href: '/admin/finance/categories', label: 'Khoản mục', c1: '#7C3AED', c2: '#A78BFA' },
  { href: '/admin/finance/cashbook', label: 'Thu–chi', c1: '#DB2777', c2: '#F472B6' },
  { href: '/admin/finance/cash', label: 'Quỹ', c1: '#059669', c2: '#34D399' },
  { href: '/admin/finance/fixed-costs', label: 'CP cố định', c1: '#D97706', c2: '#FBBF24' },
  { href: '/admin/finance/suppliers', label: 'NCC', c1: '#2563EB', c2: '#60A5FA' },
  { href: '/admin/finance/purchase-orders', label: 'Đơn mua', c1: '#4F46E5', c2: '#818CF8' },
  { href: '/admin/finance/transfers', label: 'Chuyển kho', c1: '#0EA5E9', c2: '#22D3EE' },
  { href: '/admin/finance/pnl', label: 'P&L', c1: '#E11D48', c2: '#FB7185' },
  { href: '/admin/finance/periods', label: 'Khoá kỳ', c1: '#9333EA', c2: '#C084FC' },
  { href: '/admin/finance/period-review', label: 'Bill chờ kỳ', c1: '#BE123C', c2: '#FB7185' },
  { href: '/admin/finance/export', label: 'Xuất Excel', c1: '#15803D', c2: '#4ADE80' },
  { href: '/admin/reports', label: 'Báo cáo', c1: '#F59E0B', c2: '#EF4444' },
  { href: '/admin/audit', label: 'Audit', c1: '#6366F1', c2: '#06B6D4' },
  { href: '/admin/support', label: 'Hỗ trợ PTT', c1: '#7C3AED', c2: '#C026D3' },
];

const BUSINESS_HREFS = new Set(['/admin/dashboard', '/admin/kpi', '/admin/menu-engineering', '/admin/analytics']);
const AI_HREFS = new Set(['/admin/ai']);
const COPILOT_ROLES = ['OWNER', 'CHAIN_MANAGER', 'BRANCH_MANAGER', 'ACCOUNTANT_HR', 'WAREHOUSE'];
const OWNER_ONLY_HREFS = new Set(['/admin/support']);
const MENU_WRITE_HREFS = new Set(['/admin/promotions', '/admin/menu-io']);

const SALARY_HREFS = new Set(['/admin/hrm/profiles', '/admin/hrm/pay-rules', '/admin/hrm/payroll']);
const HRM_HREFS = new Set([
  '/admin/hrm/profiles',
  '/admin/hrm/roster',
  '/admin/hrm/timesheets',
  '/admin/hrm/pay-rules',
  '/admin/hrm/payroll',
  '/admin/hrm/labor-cost',
]);

const FINANCE_HREFS = new Set([
  '/admin/finance/categories',
  '/admin/finance/cashbook',
  '/admin/finance/cash',
  '/admin/finance/fixed-costs',
  '/admin/finance/suppliers',
  '/admin/finance/pnl',
  '/admin/finance/periods',
  '/admin/finance/period-review',
  '/admin/finance/export',
]);

export function AdminShell({ children, title }: { children: React.ReactNode; title: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [saas, setSaas] = useState<SaasMe | null>(null);
  const [dark, setDark] = useState(false);

  useEffect(() => {
    const u = getUser();
    if (!u) {
      router.replace('/login');
      return;
    }
    if (u.isPlatform) {
      router.replace(homePath(u));
      return;
    }
    setUser(u);
    api<SaasMe>('/saas/me')
      .then((me) => {
        setSaas(me);
        publishSaas(me);
      })
      .catch(() => {
        setSaas(null);
        publishSaas(null);
      });
    const theme = localStorage.getItem('fnb_theme') === 'dark';
    setDark(theme);
    document.documentElement.setAttribute('data-theme', theme ? 'dark' : 'light');
  }, [router]);

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.setAttribute('data-theme', next ? 'dark' : 'light');
    localStorage.setItem('fnb_theme', next ? 'dark' : 'light');
  }

  if (!user) return null;
  const banner = subscriptionBanner(saas);

  return (
    <div className="min-h-screen grid" style={{ gridTemplateColumns: '108px 1fr' }}>
      <aside className="sticky top-0 h-screen px-3 py-4 flex flex-col items-center gap-4 text-white overflow-y-auto" style={{ background: 'var(--dock)' }}>
        <div className="w-[54px] h-[54px] rounded-[19px] grid place-items-center font-extrabold" style={{ background: 'var(--g-brand)' }}>F</div>
        <div className="text-[12px] font-extrabold tracking-wide">FNBOSAI</div>
        <nav className="flex flex-col gap-3 w-full items-center mt-2">
          {NAV.filter((item) => {
            if (!isHrefEnabled(item.href, saas?.features)) return false;
            if (BUSINESS_HREFS.has(item.href) && !['OWNER', 'CHAIN_MANAGER', 'BRANCH_MANAGER', 'ACCOUNTANT_HR'].includes(user.roleCode)) return false;
            if (AI_HREFS.has(item.href) && !COPILOT_ROLES.includes(user.roleCode)) return false;
            if (OWNER_ONLY_HREFS.has(item.href) && user.roleCode !== 'OWNER') return false;
            if (MENU_WRITE_HREFS.has(item.href) && !['OWNER', 'CHAIN_MANAGER', 'BRANCH_MANAGER'].includes(user.roleCode)) return false;
            if (user.roleCode === 'CASHIER' && (item.href === '/admin/audit' || item.href === '/admin/reports' || item.href === '/admin/devices' || FINANCE_HREFS.has(item.href) || item.href === '/admin/finance/purchase-orders' || item.href === '/admin/finance/transfers')) return false;
            if (user.roleCode === 'BARISTA' && (FINANCE_HREFS.has(item.href) || item.href.startsWith('/admin/finance') || item.href === '/admin/devices')) return false;
            if (user.roleCode === 'WAREHOUSE' && FINANCE_HREFS.has(item.href)) return false;
            if (SALARY_HREFS.has(item.href) && !['OWNER', 'ACCOUNTANT_HR'].includes(user.roleCode)) return false;
            if (HRM_HREFS.has(item.href) && ['CASHIER', 'BARISTA', 'WAREHOUSE'].includes(user.roleCode)) return false;
            return true;
          }).map((item) => {
            const active = pathname === item.href;
            return (
              <Link key={item.href} href={item.href} className="flex flex-col items-center gap-1 w-[84px] text-[11px] font-bold" style={{ color: active ? '#fff' : 'rgba(255,255,255,.62)' }}>
                <span
                  className="w-[54px] h-[54px] rounded-[19px] grid place-items-center"
                  style={{
                    background: active ? `linear-gradient(135deg, ${item.c1}, ${item.c2})` : 'rgba(255,255,255,.07)',
                    color: active ? '#fff' : item.c1,
                  }}
                >
                  ●
                </span>
                {item.label}
              </Link>
            );
          })}
        </nav>
        <button className="mt-auto text-xs font-bold" onClick={() => { clearSession(); router.push('/login'); }}>Đăng xuất</button>
      </aside>
      <div>
        <header className="h-[76px] px-7 flex items-center gap-3 sticky top-0" style={{ background: 'color-mix(in srgb, var(--bg) 84%, transparent)', backdropFilter: 'blur(14px)' }}>
          <div className="card px-4 py-2 rounded-full">
            <b>{user.tenantName}</b>
            <div className="text-xs" style={{ color: 'var(--text-3)' }}>{user.fullName} · {user.roleCode}</div>
          </div>
          {saas?.plan && <span className="chip"><span className="live" />Gói {saas.plan.name}</span>}
          <div className="flex-1" />
          <button className="btn" onClick={toggleTheme}>{dark ? 'Sáng' : 'Tối'}</button>
        </header>
        <main className="px-7 pb-10">
          {banner && <div className={`banner banner-${banner.tone}`}>{banner.text}</div>}
          <h1 className="text-3xl font-extrabold tracking-tight mb-5">{title}</h1>
          {children}
        </main>
      </div>
    </div>
  );
}
