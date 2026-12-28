'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { api, vnd } from '@/lib/api';
import { FEATURE_LABELS, FeatureCode } from '@/lib/entitlements';

export type Plan = {
  id: string;
  code: string;
  name: string;
  priceMonthly: number | string;
  priceYearly: number | string;
  maxBranches: number | null;
  maxPosDevices: number | null;
  featuresJson: string[];
  trialDays: number;
  isActive: boolean;
};

type TenantDetail = {
  tenant: { id: string; code: string; name: string; status: string };
  entitlements: {
    state: string;
    readOnly: boolean;
    plan: { code: string; name: string; maxBranches: number | null; maxPosDevices: number | null } | null;
    subscription: { billingCycle: string; status: string; startAt: string; endAt: string; graceDays: number; graceEndsAt: string } | null;
    features: Record<FeatureCode, boolean>;
  };
  subscriptions: { id: string; plan: { code: string; name: string }; billingCycle: string; status: string; price: string; startAt: string; endAt: string; isCurrent: boolean }[];
  invoices: { id: string; invoiceNo: string; amount: string; status: string; issuedAt: string; dueAt: string; paidAt: string | null }[];
  featureFlags: { featureCode: FeatureCode; enabled: boolean }[];
  supportSessions: { id: string; status: string; reason: string; expiresAt: string | null; createdAt: string }[];
  usage: { branches: { id: string; code: string; name: string; status: string }[]; posDevices: number; employees: number };
  recentErrors: { id: string; action: string; createdAt: string }[];
};

const FEATURES = Object.keys(FEATURE_LABELS) as FeatureCode[];
const fmt = (v: string | null | undefined) => (v ? new Date(v).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : '—');
const day = (v: string | null | undefined) => (v ? new Date(v).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : '—');

export function TenantDetailPanel({ tenantId, plans, onChanged }: { tenantId: string; plans: Plan[]; onChanged: () => void }) {
  const [data, setData] = useState<TenantDetail | null>(null);
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const [planCode, setPlanCode] = useState('');
  const [cycle, setCycle] = useState('MONTHLY');
  const [adjust, setAdjust] = useState({ endAt: '', graceDays: '', note: '' });
  const [statusReason, setStatusReason] = useState('');
  const [support, setSupport] = useState({ reason: '', durationMinutes: '60' });
  const [supportView, setSupportView] = useState<Record<string, unknown> | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await api<TenantDetail>(`/super-admin/tenants/${tenantId}`);
      setData(d);
      setPlanCode(d.entitlements.plan?.code ?? plans[0]?.code ?? '');
      setCycle(d.entitlements.subscription?.billingCycle ?? 'MONTHLY');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được tenant');
    }
  }, [tenantId, plans]);

  useEffect(() => {
    setSupportView(null);
    void load();
  }, [load]);

  async function run(action: () => Promise<unknown>, success: string) {
    setError('');
    setOk('');
    try {
      const res = await action();
      const warnings = (res as { warnings?: string[] } | undefined)?.warnings;
      setOk(warnings?.length ? `${success}. Lưu ý: ${warnings.join(' ')}` : success);
      await load();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Thao tác thất bại');
    }
  }

  function setFeature(code: FeatureCode, value: string) {
    const enabled = value === 'plan' ? null : value === 'on';
    void run(
      () => api(`/super-admin/tenants/${tenantId}/features`, { method: 'PUT', body: JSON.stringify({ featureCode: code, enabled }) }),
      `Đã cập nhật ${FEATURE_LABELS[code]}`,
    );
  }

  function changePlan(e: FormEvent) {
    e.preventDefault();
    void run(
      () => api(`/super-admin/tenants/${tenantId}/subscription`, { method: 'POST', body: JSON.stringify({ planCode, billingCycle: cycle }) }),
      'Đã đổi gói',
    );
  }

  function adjustSub(e: FormEvent) {
    e.preventDefault();
    void run(
      () =>
        api(`/super-admin/tenants/${tenantId}/subscription`, {
          method: 'PATCH',
          body: JSON.stringify({
            endAt: adjust.endAt ? new Date(`${adjust.endAt}T23:59:59+07:00`).toISOString() : undefined,
            graceDays: adjust.graceDays ? Number(adjust.graceDays) : undefined,
            note: adjust.note,
          }),
        }),
      'Đã điều chỉnh thuê bao',
    );
  }

  async function viewSupport() {
    setError('');
    try {
      setSupportView(await api<Record<string, unknown>>(`/super-admin/tenants/${tenantId}/support/dashboard`));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không xem được dữ liệu');
    }
  }

  if (!data) return <section className="card p-6">{error || 'Đang tải...'}</section>;
  const sub = data.entitlements.subscription;
  const override = (code: FeatureCode) => data.featureFlags.find((f) => f.featureCode === code);
  const activeSession = data.supportSessions.find((s) => s.status === 'ACTIVE');

  return (
    <section className="flex flex-col gap-5">
      <div className="card p-6">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-extrabold text-xl">{data.tenant.name}</h3>
          <span className="chip">{data.tenant.code}</span>
          <span className={`badge ${data.tenant.status === 'ACTIVE' ? 'b-ok' : 'b-danger'}`}>{data.tenant.status}</span>
          <span className={`badge ${data.entitlements.readOnly ? 'b-danger' : 'b-neutral'}`}>{data.entitlements.state}</span>
        </div>
        <p className="mt-2 text-sm">
          Gói <b>{data.entitlements.plan?.name ?? 'chưa quản lý'}</b>
          {sub && <> · {sub.billingCycle === 'YEARLY' ? 'năm' : 'tháng'} · hết hạn {day(sub.endAt)} · ân hạn {sub.graceDays} ngày (đến {day(sub.graceEndsAt)})</>}
        </p>
        <p className="text-sm muted">
          {data.usage.branches.filter((b) => b.status === 'ACTIVE').length}/{data.entitlements.plan?.maxBranches ?? '∞'} chi nhánh ·{' '}
          {data.usage.posDevices}/{data.entitlements.plan?.maxPosDevices ?? '∞'} POS · {data.usage.employees} nhân viên
        </p>
        {error && <div className="badge b-danger mt-3">{error}</div>}
        {ok && <div className="badge b-ok mt-3">{ok}</div>}
        <div className="flex flex-wrap gap-2 mt-4">
          <input className="input max-w-xs" placeholder="Lý do khoá / mở" value={statusReason} onChange={(e) => setStatusReason(e.target.value)} />
          {data.tenant.status === 'ACTIVE' ? (
            <button className="btn" disabled={statusReason.length < 3} onClick={() => run(() => api(`/super-admin/tenants/${tenantId}/status`, { method: 'POST', body: JSON.stringify({ status: 'SUSPENDED', reason: statusReason }) }), 'Đã khoá tenant')}>Khoá</button>
          ) : (
            <button className="btn btn-primary" disabled={statusReason.length < 3} onClick={() => run(() => api(`/super-admin/tenants/${tenantId}/status`, { method: 'POST', body: JSON.stringify({ status: 'ACTIVE', reason: statusReason }) }), 'Đã mở khoá tenant')}>Mở khoá</button>
          )}
          <button className="btn btn-ghost" onClick={() => run(() => api(`/super-admin/tenants/${tenantId}/sample-data`, { method: 'POST', body: JSON.stringify({ kind: 'cafe' }) }), 'Đã nạp menu mẫu cafe')}>Nạp menu mẫu cafe</button>
          <button className="btn btn-ghost" onClick={() => run(() => api(`/super-admin/tenants/${tenantId}/sample-data`, { method: 'POST', body: JSON.stringify({ kind: 'tea' }) }), 'Đã nạp menu mẫu trà sữa')}>Nạp menu mẫu trà sữa</button>
        </div>
      </div>

      <div className="grid xl:grid-cols-2 gap-5">
        <form onSubmit={changePlan} className="card p-6 flex flex-col gap-3">
          <h4 className="font-extrabold">Đổi gói / chu kỳ</h4>
          <select className="input" value={planCode} onChange={(e) => setPlanCode(e.target.value)}>
            {plans.map((p) => <option key={p.code} value={p.code}>{p.name} — {vnd(Number(p.priceMonthly))}/tháng · {vnd(Number(p.priceYearly))}/năm</option>)}
          </select>
          <select className="input" value={cycle} onChange={(e) => setCycle(e.target.value)}>
            <option value="MONTHLY">Theo tháng</option>
            <option value="YEARLY">Theo năm</option>
          </select>
          <button className="btn btn-primary">Áp dụng gói mới (phát hành hoá đơn)</button>
          <button type="button" className="btn" onClick={() => run(() => api(`/super-admin/tenants/${tenantId}/subscription/renew`, { method: 'POST', body: JSON.stringify({ cycles: 1 }) }), 'Đã gia hạn 1 chu kỳ')}>Gia hạn 1 chu kỳ</button>
        </form>
        <form onSubmit={adjustSub} className="card p-6 flex flex-col gap-3">
          <h4 className="font-extrabold">Điều chỉnh hạn / ân hạn</h4>
          <input className="input" type="date" value={adjust.endAt} onChange={(e) => setAdjust({ ...adjust, endAt: e.target.value })} />
          <input className="input" type="number" min={0} max={90} placeholder="Số ngày ân hạn" value={adjust.graceDays} onChange={(e) => setAdjust({ ...adjust, graceDays: e.target.value })} />
          <input className="input" placeholder="Ghi chú (bắt buộc)" value={adjust.note} onChange={(e) => setAdjust({ ...adjust, note: e.target.value })} />
          <button className="btn" disabled={adjust.note.length < 3 || (!adjust.endAt && !adjust.graceDays)}>Lưu điều chỉnh</button>
        </form>
      </div>

      <div className="card p-6">
        <h4 className="font-extrabold mb-2">Module (feature flag)</h4>
        <table>
          <thead><tr><th>Module</th><th>Hiệu lực</th><th>Thiết lập riêng tenant</th></tr></thead>
          <tbody>
            {FEATURES.map((code) => {
              const o = override(code);
              return (
                <tr key={code}>
                  <td className="font-bold">{FEATURE_LABELS[code]}</td>
                  <td><span className={`badge ${data.entitlements.features[code] ? 'b-ok' : 'b-neutral'}`}>{data.entitlements.features[code] ? 'Bật' : 'Tắt'}</span></td>
                  <td>
                    {code === 'POS' ? <span className="muted text-xs">Luôn bật</span> : (
                      <select className="input max-w-[200px]" value={o ? (o.enabled ? 'on' : 'off') : 'plan'} onChange={(e) => setFeature(code, e.target.value)}>
                        <option value="plan">Theo gói</option>
                        <option value="on">Bật riêng</option>
                        <option value="off">Tắt riêng</option>
                      </select>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="grid xl:grid-cols-2 gap-5">
        <div className="card p-6">
          <h4 className="font-extrabold mb-2">Lịch sử thuê bao</h4>
          <table>
            <tbody>
              {data.subscriptions.map((s) => (
                <tr key={s.id}>
                  <td className="font-bold">{s.plan.name}{s.isCurrent && <span className="badge b-ok ml-2">Hiện tại</span>}</td>
                  <td className="text-xs">{s.billingCycle} · {s.status}</td>
                  <td className="text-xs">{day(s.startAt)} → {day(s.endAt)}</td>
                  <td>{vnd(Number(s.price))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card p-6">
          <h4 className="font-extrabold mb-2">Hoá đơn</h4>
          <table>
            <tbody>
              {data.invoices.map((i) => (
                <tr key={i.id}>
                  <td className="font-bold">{i.invoiceNo}</td>
                  <td>{vnd(Number(i.amount))}</td>
                  <td><span className={`badge ${i.status === 'PAID' ? 'b-ok' : i.status === 'ISSUED' ? 'b-warn' : 'b-neutral'}`}>{i.status}</span></td>
                  <td>
                    {i.status === 'ISSUED' && (
                      <div className="flex gap-1">
                        <button className="btn btn-ghost" onClick={() => run(() => api(`/super-admin/invoices/${i.id}/pay`, { method: 'POST', body: JSON.stringify({ method: 'BANK_TRANSFER' }) }), 'Đã ghi nhận thanh toán')}>Đã thu</button>
                        <button className="btn btn-ghost" onClick={() => run(() => api(`/super-admin/invoices/${i.id}/void`, { method: 'POST', body: JSON.stringify({ note: 'Huỷ từ Super Admin' }) }), 'Đã huỷ hoá đơn')}>Huỷ</button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {!data.invoices.length && <tr><td className="muted">Chưa có hoá đơn</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card p-6">
        <h4 className="font-extrabold mb-2">Hỗ trợ (BR-22)</h4>
        <p className="text-sm muted mb-3">
          Super Admin không xem được dữ liệu kinh doanh của tenant nếu chủ quán chưa duyệt phiên hỗ trợ. Mọi lần truy cập (kể cả bị từ chối) đều ghi audit của tenant.
        </p>
        <div className="flex flex-wrap gap-2">
          <input className="input flex-1 min-w-[240px]" placeholder="Lý do hỗ trợ (tối thiểu 10 ký tự)" value={support.reason} onChange={(e) => setSupport({ ...support, reason: e.target.value })} />
          <input className="input max-w-[140px]" type="number" min={5} max={480} value={support.durationMinutes} onChange={(e) => setSupport({ ...support, durationMinutes: e.target.value })} />
          <button className="btn btn-primary" disabled={support.reason.length < 10} onClick={() => run(() => api(`/super-admin/tenants/${tenantId}/support-sessions`, { method: 'POST', body: JSON.stringify({ reason: support.reason, durationMinutes: Number(support.durationMinutes) }) }), 'Đã gửi yêu cầu, chờ chủ quán duyệt')}>Gửi yêu cầu</button>
          <button className="btn" onClick={viewSupport}>Xem dashboard tenant</button>
        </div>
        <table className="mt-3">
          <tbody>
            {data.supportSessions.map((s) => (
              <tr key={s.id}>
                <td className="text-xs">{fmt(s.createdAt)}</td>
                <td>{s.reason}</td>
                <td><span className={`badge ${s.status === 'ACTIVE' ? 'b-ok' : s.status === 'PENDING' ? 'b-warn' : 'b-neutral'}`}>{s.status}</span></td>
                <td className="text-xs">{s.expiresAt ? `hết hạn ${fmt(s.expiresAt)}` : ''}</td>
                <td>{s.status === 'ACTIVE' && <button className="btn btn-ghost" onClick={() => run(() => api(`/super-admin/support-sessions/${s.id}/close`, { method: 'POST' }), 'Đã đóng phiên')}>Đóng</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {supportView && activeSession && (
          <pre className="text-xs mt-3 p-3 rounded-2xl overflow-x-auto max-h-80" style={{ background: 'var(--surface-3)' }}>
            {JSON.stringify({ today: supportView.today, kpi: supportView.kpi, lowStock: supportView.lowStock, topItems: supportView.topItems }, null, 2)}
          </pre>
        )}
      </div>

      {data.recentErrors.length > 0 && (
        <div className="card p-6">
          <h4 className="font-extrabold mb-2">Sự kiện vận hành gần đây</h4>
          <table>
            <tbody>
              {data.recentErrors.map((e) => <tr key={e.id}><td className="text-xs">{fmt(e.createdAt)}</td><td>{e.action}</td></tr>)}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
