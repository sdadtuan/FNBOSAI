'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { AdminShell, useSaas } from '@/components/AdminShell';
import { api, downloadApi, getUser, vnd } from '@/lib/api';
import { pctText, vnToday } from '@/lib/period';

type Branch = { id: string; name: string; status: string };
type Metric = 'REVENUE' | 'ORDERS' | 'AOV' | 'GROSS_PROFIT';
type Progress = {
  metric: Metric;
  target: number | null;
  actual: number;
  pct: number | null;
  forecast: number | null;
  forecastPct: number | null;
  expectedPct: number;
  status: 'ACHIEVED' | 'ON_TRACK' | 'BEHIND' | 'NO_TARGET';
};
type KpiReport = {
  periodKey: string;
  methodology: string;
  branches: { branchId: string; branchName: string; elapsedPct: number; metrics: Progress[] }[];
  chain: Progress[];
  alerts: { branchName: string; message: string }[];
};
type Target = { id: string; branchId: string; periodType: string; periodKey: string; metric: Metric; targetValue: number };

const METRIC_LABELS: Record<Metric, string> = {
  REVENUE: 'Doanh thu',
  ORDERS: 'Số bill',
  AOV: 'Giá trị TB/bill',
  GROSS_PROFIT: 'Lãi gộp',
};
const STATUS: Record<Progress['status'], [string, string]> = {
  ACHIEVED: ['Đã đạt', 'b-ok'],
  ON_TRACK: ['Đúng tiến độ', 'b-ok'],
  BEHIND: ['Chậm tiến độ', 'b-danger'],
  NO_TARGET: ['Chưa đặt', 'b-neutral'],
};
const money = (m: Metric, v: number | null) => (v == null ? '—' : m === 'ORDERS' ? v.toLocaleString('vi-VN') : vnd(v));

function ProgressRows({ rows }: { rows: Progress[] }) {
  return (
    <table>
      <thead><tr><th>Chỉ tiêu</th><th>Mục tiêu</th><th>Thực đạt</th><th>% đạt</th><th>Tiến độ kỳ</th><th>Dự báo cuối kỳ</th><th>Trạng thái</th></tr></thead>
      <tbody>
        {rows.map((m) => (
          <tr key={m.metric}>
            <td className="font-extrabold">{METRIC_LABELS[m.metric]}</td>
            <td>{money(m.metric, m.target)}</td>
            <td className="font-bold">{money(m.metric, m.actual)}</td>
            <td style={{ minWidth: 140 }}>
              <div className="font-bold">{pctText(m.pct)}</div>
              <div className="bar mt-1"><i style={{ width: `${Math.min(100, m.pct ?? 0)}%` }} /></div>
            </td>
            <td>{pctText(m.expectedPct)}</td>
            <td>{money(m.metric, m.forecast)} <span className="muted">({pctText(m.forecastPct)})</span></td>
            <td><span className={`badge ${STATUS[m.status][1]}`}>{STATUS[m.status][0]}</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function KpiPage() {
  const saas = useSaas();
  const canWrite = ['OWNER', 'CHAIN_MANAGER'].includes(getUser()?.roleCode ?? '') && !saas?.readOnly;
  const [branches, setBranches] = useState<Branch[]>([]);
  const [periodKey, setPeriodKey] = useState(vnToday().slice(0, 7));
  const [branchId, setBranchId] = useState('');
  const [report, setReport] = useState<KpiReport | null>(null);
  const [targets, setTargets] = useState<Target[]>([]);
  const [form, setForm] = useState({ branchId: '', metric: 'REVENUE' as Metric, targetValue: '' });
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const qs = `periodType=MONTH&periodKey=${periodKey}${branchId ? `&branchId=${branchId}` : ''}`;
      const [r, t] = await Promise.all([
        api<KpiReport>(`/business/kpi?${qs}`),
        api<Target[]>(`/business/kpi-targets?periodKey=${periodKey}${branchId ? `&branchId=${branchId}` : ''}`),
      ]);
      setReport(r);
      setTargets(t);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được KPI');
    }
  }, [periodKey, branchId]);

  useEffect(() => {
    api<Branch[]>('/branches')
      .then((rows) => {
        const active = rows.filter((b) => b.status === 'ACTIVE');
        setBranches(active);
        setForm((f) => ({ ...f, branchId: f.branchId || active[0]?.id || '' }));
      })
      .catch(() => undefined);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api('/business/kpi-targets', {
        method: 'POST',
        body: JSON.stringify({ branchId: form.branchId, periodType: 'MONTH', periodKey, metric: form.metric, targetValue: Number(form.targetValue) }),
      });
      setForm({ ...form, targetValue: '' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không lưu được chỉ tiêu');
    }
  }

  async function remove(id: string) {
    await api(`/business/kpi-targets/${id}`, { method: 'DELETE' }).catch((err) => setError(err.message));
    await load();
  }

  const branchName = (id: string) => branches.find((b) => b.id === id)?.name ?? id;

  return (
    <AdminShell title="KPI & dự báo">
      <div className="flex flex-wrap gap-2 items-center mb-4">
        <input className="input max-w-[180px]" type="month" value={periodKey} onChange={(e) => setPeriodKey(e.target.value)} />
        <select className="input max-w-xs" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
          <option value="">Tất cả chi nhánh</option>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <button className="btn" onClick={() => downloadApi(`/business/export?type=kpi&format=xlsx&periodType=MONTH&periodKey=${periodKey}${branchId ? `&branchId=${branchId}` : ''}`, `kpi-${periodKey}.xlsx`).catch((e) => setError(e.message))}>Xuất Excel</button>
        <button className="btn btn-ghost" onClick={() => downloadApi(`/business/export?type=kpi&format=csv&periodType=MONTH&periodKey=${periodKey}${branchId ? `&branchId=${branchId}` : ''}`, `kpi-${periodKey}.csv`).catch((e) => setError(e.message))}>CSV</button>
      </div>
      {error && <div className="badge b-danger mb-3">{error}</div>}
      {report?.alerts.map((a) => <div key={a.branchName} className="banner banner-warn">{a.message}</div>)}

      <div className="grid xl:grid-cols-[1.6fr_.7fr] gap-5">
        <div className="flex flex-col gap-5">
          {report && !branchId && report.branches.length > 1 && (
            <section className="card p-6" style={{ background: 'var(--p-lav)', boxShadow: 'none' }}>
              <h3 className="font-extrabold text-lg mb-2">Toàn chuỗi</h3>
              <ProgressRows rows={report.chain} />
            </section>
          )}
          {report?.branches.map((b) => (
            <section key={b.branchId} className="card p-6">
              <div className="flex items-center justify-between mb-2">
                <h3 className="font-extrabold text-lg">{b.branchName}</h3>
                <span className="chip">Đã qua {pctText(b.elapsedPct)} kỳ</span>
              </div>
              <ProgressRows rows={b.metrics} />
            </section>
          ))}
          {report && <p className="text-xs muted">{report.methodology}</p>}
        </div>

        <aside className="flex flex-col gap-5">
          {canWrite && (
            <form onSubmit={save} className="card p-6 flex flex-col gap-3">
              <h3 className="font-extrabold text-lg">Đặt chỉ tiêu tháng {periodKey}</h3>
              <select className="input" value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })}>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
              <select className="input" value={form.metric} onChange={(e) => setForm({ ...form, metric: e.target.value as Metric })}>
                {(Object.keys(METRIC_LABELS) as Metric[]).map((m) => <option key={m} value={m}>{METRIC_LABELS[m]}</option>)}
              </select>
              <input className="input" type="number" min={0} placeholder="Giá trị mục tiêu" value={form.targetValue} onChange={(e) => setForm({ ...form, targetValue: e.target.value })} />
              <button className="btn btn-primary" disabled={!form.targetValue}>Lưu chỉ tiêu</button>
            </form>
          )}
          <section className="card p-6">
            <h3 className="font-extrabold text-lg mb-2">Chỉ tiêu đã đặt</h3>
            <table>
              <tbody>
                {targets.map((t) => (
                  <tr key={t.id}>
                    <td>{branchName(t.branchId)}<div className="text-xs muted">{METRIC_LABELS[t.metric]}</div></td>
                    <td className="font-bold">{money(t.metric, Number(t.targetValue))}</td>
                    <td>{canWrite && <button className="btn btn-ghost" onClick={() => remove(t.id)}>Xoá</button>}</td>
                  </tr>
                ))}
                {!targets.length && <tr><td className="muted">Chưa có chỉ tiêu cho kỳ này</td></tr>}
              </tbody>
            </table>
          </section>
        </aside>
      </div>
    </AdminShell>
  );
}
