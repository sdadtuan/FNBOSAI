'use client';

import { useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api, vnd } from '@/lib/api';

type Branch = { id: string; name: string };
type Labor = { laborCost: number; netRevenue: number; laborCostPct: number; targetPct?: number; overTarget?: boolean; provisional: boolean; label: string };
type Kpi = { employeeId: string; revenue: number; aov: number; voidRate: number };

export default function LaborCostPage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState('');
  const [from, setFrom] = useState('2026-08-01');
  const [to, setTo] = useState('2026-08-31');
  const [labor, setLabor] = useState<Labor | null>(null);
  const [kpi, setKpi] = useState<Kpi[]>([]);
  const [error, setError] = useState('');

  async function load(bid = branchId) {
    try {
      const br = await api<Branch[]>('/branches');
      setBranches(br);
      const next = bid || br[0]?.id || '';
      setBranchId(next);
      if (!next) return;
      setLabor(await api<Labor>(`/hrm/labor-cost?branchId=${next}&from=${from}&to=${to}`));
      setKpi(await api<Kpi[]>(`/hrm/kpi?branchId=${next}&from=${from}&to=${to}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được Labor Cost');
    }
  }

  useEffect(() => { void load(); }, []);

  return (
    <AdminShell title="Labor Cost %">
      {error && <div className="badge b-danger mb-3">{error}</div>}
      <div className="flex flex-wrap gap-2 mb-5">
        <select className="input max-w-xs" value={branchId} onChange={(e) => { setBranchId(e.target.value); void load(e.target.value); }}>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <input className="input max-w-[160px]" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        <input className="input max-w-[160px]" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        <button className="btn btn-primary" onClick={() => void load()}>Xem</button>
      </div>
      {labor && (
        <section className="card p-6 mb-5">
          <div className="flex gap-3 mb-3">
            <span className="badge">{labor.laborCostPct.toFixed(1)}%</span>
            <span className={`badge ${labor.provisional ? 'b-warn' : ''}`}>{labor.label}</span>
            {labor.targetPct != null && <span className={`badge ${labor.overTarget ? 'b-danger' : ''}`}>Ngưỡng {labor.targetPct}%</span>}
          </div>
          <div>Chi phí nhân sự {vnd(labor.laborCost)} / doanh thu thuần {vnd(labor.netRevenue)}</div>
        </section>
      )}
      <section className="card p-6">
        <h3 className="font-extrabold text-lg mb-3">KPI nhân viên</h3>
        <table>
          <thead><tr><th>Nhân viên</th><th>Doanh thu</th><th>AOV</th><th>Tỷ lệ huỷ</th></tr></thead>
          <tbody>
            {kpi.map((k) => (
              <tr key={k.employeeId}>
                <td>{k.employeeId.slice(0, 8)}</td>
                <td>{vnd(k.revenue)}</td>
                <td>{vnd(k.aov)}</td>
                <td>{k.voidRate.toFixed(1)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </AdminShell>
  );
}
