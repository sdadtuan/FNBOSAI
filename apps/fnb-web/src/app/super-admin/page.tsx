'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, clearSession, getUser, SessionUser, vnd } from '@/lib/api';
import { FEATURE_LABELS, FeatureCode, homePath } from '@/lib/entitlements';
import { compactVnd } from '@/lib/period';
import { Plan, TenantDetailPanel } from '@/components/SuperAdminTenant';

type Dashboard = {
  mrr: number;
  arr: number;
  method: string;
  counts: { total: number; active: number; trial: number; grace: number; expired: number; suspended: number; cancelled: number; unmanaged: number };
  churn30d: { churned: number; rate: number };
  byPlan: { planCode: string; planName: string; tenants: number; mrr: number }[];
  breakdown: { tenantId: string; code: string; name: string; planCode: string; billingCycle: string; price: number; mrr: number }[];
  outstandingInvoices: { count: number; amount: number };
};
type TenantRow = {
  id: string;
  code: string;
  name: string;
  status: string;
  state: string;
  plan: { code: string; name: string } | null;
  billingCycle: string | null;
  endAt: string | null;
  branches: number;
  employees: number;
  posDevices: number;
};
type Invoice = { id: string; invoiceNo: string; amount: string; status: string; issuedAt: string; dueAt: string; tenant?: { code: string; name: string } };
type Session = { id: string; status: string; reason: string; requestedByEmail: string; expiresAt: string | null; createdAt: string; tenant: { code: string; name: string } };
type Tab = 'overview' | 'tenants' | 'plans' | 'invoices' | 'support' | 'ai';
type AiUsageRow = {
  tenantId: string;
  tenant: { id: string; code: string; name: string };
  _sum: { costUsd: number | null; promptTokens: number | null; completionTokens: number | null };
  _count: { _all: number };
};

const FEATURES = Object.keys(FEATURE_LABELS) as FeatureCode[];
const STATE_BADGE: Record<string, string> = { ACTIVE: 'b-ok', TRIAL: 'b-neutral', GRACE: 'b-warn', READ_ONLY: 'b-danger', UNMANAGED: 'b-neutral' };
const emptyOnboard = () => ({
  code: '',
  name: '',
  ownerFullName: '',
  ownerEmail: '',
  ownerPassword: '',
  branchCode: 'CN1',
  branchName: 'Chi nhánh 1',
  branchAddress: '',
  planCode: 'STARTER',
  billingCycle: 'MONTHLY',
  trial: true,
  sampleData: 'cafe',
});

export default function SuperAdminPage() {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [dash, setDash] = useState<Dashboard | null>(null);
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [onboard, setOnboard] = useState(emptyOnboard);
  const [onboardResult, setOnboardResult] = useState('');
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const [aiUsage, setAiUsage] = useState<AiUsageRow[]>([]);

  useEffect(() => {
    const u = getUser();
    if (!u) {
      router.replace('/login');
      return;
    }
    if (!u.isPlatform) {
      router.replace(homePath(u));
      return;
    }
    setUser(u);
  }, [router]);

  const load = useCallback(async () => {
    setError('');
    try {
      const [d, t, p, i, s] = await Promise.all([
        api<Dashboard>('/super-admin/dashboard'),
        api<TenantRow[]>('/super-admin/tenants'),
        api<Plan[]>('/super-admin/plans'),
        api<Invoice[]>('/super-admin/invoices'),
        api<Session[]>('/super-admin/support-sessions'),
      ]);
      setDash(d);
      setTenants(t);
      setPlans(p);
      setInvoices(i);
      setSessions(s);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được dữ liệu');
    }
  }, []);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  useEffect(() => {
    if (!user || tab !== 'ai') return;
    api<AiUsageRow[]>('/super-admin/ai/usage')
      .then(setAiUsage)
      .catch((err) => setError(err instanceof Error ? err.message : 'Không tải AI usage'));
  }, [user, tab]);

  async function submitOnboard(e: FormEvent) {
    e.preventDefault();
    setError('');
    setOnboardResult('');
    try {
      const res = await api<{ tenant: { id: string; code: string }; initialPassword?: string }>('/super-admin/tenants', {
        method: 'POST',
        body: JSON.stringify({ ...onboard, code: onboard.code.toUpperCase(), ownerPassword: onboard.ownerPassword || undefined }),
      });
      setOnboardResult(
        `Đã tạo ${res.tenant.code}. Chủ quán đăng nhập bằng mã ${res.tenant.code} / ${onboard.ownerEmail}` +
          (res.initialPassword ? ` / mật khẩu tạm: ${res.initialPassword} (chỉ hiển thị một lần)` : ''),
      );
      setOnboard(emptyOnboard());
      setSelected(res.tenant.id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tạo được tenant');
    }
  }

  async function updatePlan(plan: Plan, patch: Record<string, unknown>) {
    setError('');
    try {
      await api(`/super-admin/plans/${plan.id}`, { method: 'PATCH', body: JSON.stringify(patch) });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không cập nhật được gói');
    }
  }

  if (!user) return null;
  const filtered = tenants.filter((t) => !q || `${t.code} ${t.name}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <div className="min-h-screen" style={{ background: 'var(--bg)' }}>
      <header className="px-7 h-[76px] flex items-center gap-3 text-white" style={{ background: 'var(--dock)' }}>
        <div className="w-[44px] h-[44px] rounded-[15px] grid place-items-center font-extrabold" style={{ background: 'var(--g-brand)' }}>P</div>
        <div>
          <b>PTT · Super Admin SaaS</b>
          <div className="text-xs opacity-70">{user.fullName} · {user.email}</div>
        </div>
        <div className="flex-1" />
        <button className="btn" onClick={() => { clearSession(); router.push('/login'); }}>Đăng xuất</button>
      </header>
      <main className="px-7 py-6">
        <div className="tabs">
          {([
            ['overview', 'Tổng quan'],
            ['tenants', 'Tenant & onboarding'],
            ['plans', 'Gói dịch vụ'],
            ['invoices', 'Hoá đơn'],
            ['support', 'Phiên hỗ trợ'],
            ['ai', 'Quản trị AI'],
          ] as [Tab, string][]).map(([key, label]) => (
            <button key={key} className={`btn ${tab === key ? 'btn-primary' : ''}`} onClick={() => setTab(key)}>{label}</button>
          ))}
        </div>
        {error && <div className="badge b-danger mb-3">{error}</div>}

        {tab === 'overview' && dash && (
          <>
            <section className="bento">
              <article className="tile t-rev">
                <span className="tile-label"><span className="tile-ico">₫</span>MRR</span>
                <div className="big">{compactVnd(dash.mrr)}<small>đ</small></div>
                <div className="tile-sub">ARR {compactVnd(dash.arr)}đ · gói năm tính 1/12 mỗi tháng</div>
              </article>
              <article className="tile t-profit">
                <span className="tile-label"><span className="tile-ico">#</span>Tenant</span>
                <div className="big">{dash.counts.total}</div>
                <div className="tile-sub">{dash.counts.active} đang hoạt động · {dash.counts.trial} dùng thử · {dash.counts.grace} ân hạn</div>
              </article>
              <article className="tile t-ai">
                <span className="tile-label">Churn 30 ngày</span>
                <div className="mid">{dash.churn30d.rate}%</div>
                <div className="tile-sub">{dash.churn30d.churned} tenant rời/hết hạn</div>
              </article>
              <article className="tile t-food">
                <span className="tile-label">Hết hạn (chỉ xem)</span>
                <div className="mid">{dash.counts.expired}</div>
                <div className="tile-sub">{dash.counts.suspended} đang bị khoá</div>
              </article>
              <article className="tile t-labor">
                <span className="tile-label">Công nợ hoá đơn</span>
                <div className="mid">{compactVnd(dash.outstandingInvoices.amount)}</div>
                <div className="tile-sub">{dash.outstandingInvoices.count} hoá đơn chờ thu</div>
              </article>
            </section>
            <div className="grid xl:grid-cols-[.7fr_1.3fr] gap-5">
              <section className="card p-6">
                <h3 className="font-extrabold text-lg mb-2">MRR theo gói</h3>
                <table>
                  <tbody>
                    {dash.byPlan.map((p) => <tr key={p.planCode}><td className="font-bold">{p.planName}</td><td>{p.tenants} tenant</td><td className="font-bold">{vnd(p.mrr)}</td></tr>)}
                  </tbody>
                </table>
              </section>
              <section className="card p-6">
                <h3 className="font-extrabold text-lg mb-2">Chi tiết MRR</h3>
                <table>
                  <thead><tr><th>Tenant</th><th>Gói</th><th>Chu kỳ</th><th>Giá</th><th>MRR</th></tr></thead>
                  <tbody>
                    {dash.breakdown.map((b) => (
                      <tr key={b.tenantId}>
                        <td className="font-bold">{b.name}<div className="text-xs muted">{b.code}</div></td>
                        <td>{b.planCode}</td>
                        <td>{b.billingCycle === 'YEARLY' ? 'Năm' : 'Tháng'}</td>
                        <td>{vnd(b.price)}</td>
                        <td className="font-bold">{vnd(b.mrr)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="text-xs muted mt-3">{dash.method}</p>
              </section>
            </div>
          </>
        )}

        {tab === 'tenants' && (
          <div className="grid xl:grid-cols-[.9fr_1.4fr] gap-5 items-start">
            <div className="flex flex-col gap-5">
              <section className="card p-6">
                <input className="input mb-3" placeholder="Tìm mã / tên tenant" value={q} onChange={(e) => setQ(e.target.value)} />
                <table>
                  <tbody>
                    {filtered.map((t) => (
                      <tr key={t.id} onClick={() => setSelected(t.id)} style={{ cursor: 'pointer', background: selected === t.id ? 'var(--surface-3)' : undefined }}>
                        <td className="font-bold">{t.name}<div className="text-xs muted">{t.code} · {t.branches} CN · {t.posDevices} POS</div></td>
                        <td>{t.plan?.name ?? '—'}</td>
                        <td>
                          <span className={`badge ${t.status !== 'ACTIVE' ? 'b-danger' : STATE_BADGE[t.state] ?? 'b-neutral'}`}>{t.status !== 'ACTIVE' ? t.status : t.state}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
              <form onSubmit={submitOnboard} className="card p-6 flex flex-col gap-3">
                <h3 className="font-extrabold text-lg">Onboarding tenant mới</h3>
                <input className="input" placeholder="Mã tenant (VD: TRA_SUA_X)" value={onboard.code} onChange={(e) => setOnboard({ ...onboard, code: e.target.value })} />
                <input className="input" placeholder="Tên thương hiệu" value={onboard.name} onChange={(e) => setOnboard({ ...onboard, name: e.target.value })} />
                <input className="input" placeholder="Họ tên chủ quán" value={onboard.ownerFullName} onChange={(e) => setOnboard({ ...onboard, ownerFullName: e.target.value })} />
                <input className="input" type="email" placeholder="Email chủ quán" value={onboard.ownerEmail} onChange={(e) => setOnboard({ ...onboard, ownerEmail: e.target.value })} />
                <input className="input" type="password" placeholder="Mật khẩu (để trống để hệ thống tạo)" value={onboard.ownerPassword} onChange={(e) => setOnboard({ ...onboard, ownerPassword: e.target.value })} />
                <div className="grid grid-cols-2 gap-2">
                  <input className="input" placeholder="Mã chi nhánh" value={onboard.branchCode} onChange={(e) => setOnboard({ ...onboard, branchCode: e.target.value })} />
                  <input className="input" placeholder="Tên chi nhánh" value={onboard.branchName} onChange={(e) => setOnboard({ ...onboard, branchName: e.target.value })} />
                </div>
                <input className="input" placeholder="Địa chỉ chi nhánh" value={onboard.branchAddress} onChange={(e) => setOnboard({ ...onboard, branchAddress: e.target.value })} />
                <div className="grid grid-cols-2 gap-2">
                  <select className="input" value={onboard.planCode} onChange={(e) => setOnboard({ ...onboard, planCode: e.target.value })}>
                    {plans.filter((p) => p.isActive).map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
                  </select>
                  <select className="input" value={onboard.billingCycle} onChange={(e) => setOnboard({ ...onboard, billingCycle: e.target.value })}>
                    <option value="MONTHLY">Theo tháng</option>
                    <option value="YEARLY">Theo năm</option>
                  </select>
                </div>
                <select className="input" value={onboard.sampleData} onChange={(e) => setOnboard({ ...onboard, sampleData: e.target.value })}>
                  <option value="cafe">Menu mẫu quán cafe</option>
                  <option value="tea">Menu mẫu trà sữa</option>
                  <option value="none">Không nạp dữ liệu mẫu</option>
                </select>
                <label className="font-bold text-sm flex gap-2 items-center"><input type="checkbox" checked={onboard.trial} onChange={(e) => setOnboard({ ...onboard, trial: e.target.checked })} /> Bắt đầu bằng dùng thử</label>
                <button className="btn btn-primary" disabled={!onboard.code || !onboard.name || !onboard.ownerEmail || !onboard.ownerFullName}>Tạo tenant</button>
                {onboardResult && <div className="badge b-ok" style={{ whiteSpace: 'normal' }}>{onboardResult}</div>}
              </form>
            </div>
            {selected ? <TenantDetailPanel tenantId={selected} plans={plans} onChanged={load} /> : <section className="card p-6 muted">Chọn một tenant để xem chi tiết.</section>}
          </div>
        )}

        {tab === 'plans' && (
          <section className="card p-6">
            <table>
              <thead><tr><th>Gói</th><th>Giá tháng</th><th>Giá năm</th><th>Chi nhánh</th><th>POS</th><th>Module</th><th>Trạng thái</th></tr></thead>
              <tbody>
                {plans.map((p) => (
                  <tr key={p.id}>
                    <td className="font-extrabold">{p.name}<div className="text-xs muted">{p.code} · dùng thử {p.trialDays} ngày</div></td>
                    <td><input className="input max-w-[140px]" type="number" defaultValue={Number(p.priceMonthly)} onBlur={(e) => Number(e.target.value) !== Number(p.priceMonthly) && updatePlan(p, { priceMonthly: Number(e.target.value) })} /></td>
                    <td><input className="input max-w-[150px]" type="number" defaultValue={Number(p.priceYearly)} onBlur={(e) => Number(e.target.value) !== Number(p.priceYearly) && updatePlan(p, { priceYearly: Number(e.target.value) })} /></td>
                    <td>{p.maxBranches ?? '∞'}</td>
                    <td>{p.maxPosDevices ?? '∞'}</td>
                    <td>
                      <div className="flex flex-wrap gap-1">
                        {FEATURES.map((f) => {
                          const on = p.featuresJson.includes(f) || f === 'POS';
                          return (
                            <button
                              key={f}
                              className={`badge ${on ? 'b-ok' : 'b-neutral'}`}
                              disabled={f === 'POS'}
                              onClick={() => updatePlan(p, { features: on ? p.featuresJson.filter((x) => x !== f) : [...p.featuresJson, f] })}
                            >
                              {FEATURE_LABELS[f]}
                            </button>
                          );
                        })}
                      </div>
                    </td>
                    <td><button className={`badge ${p.isActive ? 'b-ok' : 'b-neutral'}`} onClick={() => updatePlan(p, { isActive: !p.isActive })}>{p.isActive ? 'Đang bán' : 'Ngừng bán'}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-xs muted mt-3">Đổi giá không ảnh hưởng thuê bao đang chạy; áp dụng khi gia hạn hoặc đổi gói.</p>
          </section>
        )}

        {tab === 'invoices' && (
          <section className="card p-6">
            <table>
              <thead><tr><th>Số HĐ</th><th>Tenant</th><th>Số tiền</th><th>Phát hành</th><th>Hạn</th><th>Trạng thái</th><th></th></tr></thead>
              <tbody>
                {invoices.map((i) => (
                  <tr key={i.id}>
                    <td className="font-bold">{i.invoiceNo}</td>
                    <td>{i.tenant?.name ?? '—'}</td>
                    <td>{vnd(Number(i.amount))}</td>
                    <td className="text-xs">{new Date(i.issuedAt).toLocaleDateString('vi-VN')}</td>
                    <td className="text-xs">{new Date(i.dueAt).toLocaleDateString('vi-VN')}</td>
                    <td><span className={`badge ${i.status === 'PAID' ? 'b-ok' : i.status === 'ISSUED' ? 'b-warn' : 'b-neutral'}`}>{i.status}</span></td>
                    <td>{i.status === 'ISSUED' && <button className="btn btn-ghost" onClick={() => api(`/super-admin/invoices/${i.id}/pay`, { method: 'POST', body: JSON.stringify({ method: 'BANK_TRANSFER' }) }).then(load).catch((e) => setError(e.message))}>Đã thu</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {tab === 'ai' && (
          <section className="card p-6 space-y-5">
            <h3 className="font-extrabold text-lg">Chi phí & token AI theo tenant</h3>
            <table>
              <thead>
                <tr><th>Tenant</th><th>Lượt gọi</th><th>Token vào</th><th>Token ra</th><th>Chi phí USD</th><th></th></tr>
              </thead>
              <tbody>
                {aiUsage.map((row) => (
                  <tr key={row.tenantId}>
                    <td className="font-bold">{row.tenant?.name ?? '—'}<div className="text-xs muted font-mono">{row.tenant?.code ?? row.tenantId}</div></td>
                    <td>{row._count._all}</td>
                    <td>{row._sum.promptTokens ?? 0}</td>
                    <td>{row._sum.completionTokens ?? 0}</td>
                    <td className="font-bold">{(row._sum.costUsd ?? 0).toFixed(4)}</td>
                    <td className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={() =>
                          api(`/super-admin/ai/kill-tenant/${row.tenantId}`, { method: 'POST' })
                            .then(() => setError('Đã tắt AI cho tenant (kill switch).'))
                            .catch((e) => setError(e.message))
                        }
                      >
                        Tắt AI tenant
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() =>
                          api(`/super-admin/ai/resume-tenant/${row.tenantId}`, { method: 'POST' })
                            .then(() => setError('Đã mở lại AI cho tenant.'))
                            .catch((e) => setError(e.message))
                        }
                      >
                        Mở lại AI tenant
                      </button>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => {
                          const daily = prompt('Hạn mức ngày USD?', '2');
                          const monthly = prompt('Hạn mức tháng USD?', '30');
                          if (daily == null) return;
                          return api(`/super-admin/ai/budgets/${row.tenantId}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ dailyCapUsd: Number(daily), monthlyCapUsd: Number(monthly ?? 30) }),
                          }).catch((e) => setError(e.message));
                        }}
                      >
                        Sửa hạn mức
                      </button>
                    </td>
                  </tr>
                ))}
                {!aiUsage.length && <tr><td colSpan={6} className="muted">Chưa có nhật ký AI.</td></tr>}
              </tbody>
            </table>
            <div className="flex gap-2">
              <button type="button" className="btn btn-danger" onClick={() => api('/super-admin/ai/kill-platform', { method: 'POST' }).then(() => setError('Đã bật kill switch toàn nền tảng.')).catch((e) => setError(e.message))}>
                Tắt AI toàn nền tảng
              </button>
              <button type="button" className="btn btn-primary" onClick={() => api('/super-admin/ai/resume-platform', { method: 'POST' }).then(() => setError('Đã mở lại AI nền tảng.')).catch((e) => setError(e.message))}>
                Mở lại AI nền tảng
              </button>
            </div>
          </section>
        )}

        {tab === 'support' && (
          <section className="card p-6">
            <table>
              <thead><tr><th>Tenant</th><th>Lý do</th><th>Người yêu cầu</th><th>Trạng thái</th><th>Hết hạn</th><th></th></tr></thead>
              <tbody>
                {sessions.map((s) => (
                  <tr key={s.id}>
                    <td className="font-bold">{s.tenant.name}<div className="text-xs muted">{s.tenant.code}</div></td>
                    <td>{s.reason}</td>
                    <td>{s.requestedByEmail}</td>
                    <td><span className={`badge ${s.status === 'ACTIVE' ? 'b-ok' : s.status === 'PENDING' ? 'b-warn' : 'b-neutral'}`}>{s.status}</span></td>
                    <td className="text-xs">{s.expiresAt ? new Date(s.expiresAt).toLocaleString('vi-VN') : '—'}</td>
                    <td>{s.status === 'ACTIVE' && <button className="btn btn-ghost" onClick={() => api(`/super-admin/support-sessions/${s.id}/close`, { method: 'POST' }).then(load).catch((e) => setError(e.message))}>Đóng</button>}</td>
                  </tr>
                ))}
                {!sessions.length && <tr><td className="muted">Chưa có phiên hỗ trợ</td></tr>}
              </tbody>
            </table>
          </section>
        )}
      </main>
    </div>
  );
}
