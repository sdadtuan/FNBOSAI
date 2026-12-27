'use client';

import { useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api, getUser, vnd } from '@/lib/api';

type Branch = { id: string; name: string };
type Pnl = {
  laborProvisional: boolean;
  laborLabel?: string;
  foodCostPct: number;
  primeCostPct: number;
  breakEvenRevenue: number;
  lines: { line: number; name: string; amount: number; pct: number }[];
  branches?: { branchId: string; name: string; netProfit: number; marginPct: number }[];
};

export default function PnlPage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState('');
  const [from, setFrom] = useState('2026-12-01');
  const [to, setTo] = useState('2026-12-31');
  const [pnl, setPnl] = useState<Pnl | null>(null);
  const [chain, setChain] = useState<Pnl | null>(null);
  const [error, setError] = useState('');
  const user = typeof window !== 'undefined' ? getUser() : null;
  const canChain = user && ['OWNER', 'CHAIN_MANAGER', 'ACCOUNTANT_HR'].includes(user.roleCode);

  async function load() {
    setError('');
    try {
      const br = await api<Branch[]>('/branches');
      setBranches(br);
      const bid = branchId || br[0]?.id || '';
      setBranchId(bid);
      if (bid) setPnl(await api<Pnl>(`/finance/pnl?branchId=${bid}&from=${from}&to=${to}`));
      if (canChain) setChain(await api<Pnl>(`/finance/pnl/chain?from=${from}&to=${to}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được P&L');
    }
  }

  useEffect(() => { void load(); }, []);

  return (
    <AdminShell title="Báo cáo P&L">
      {error && <div className="badge b-danger mb-3">{error}</div>}
      <div className="flex flex-wrap gap-2 mb-5">
        <select className="input max-w-xs" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <input className="input max-w-[160px]" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        <input className="input max-w-[160px]" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        <button className="btn btn-primary" onClick={() => void load()}>Xem</button>
      </div>
      {pnl && (
        <section className="card p-6 mb-5">
          <div className="flex gap-3 mb-3">
            <span className="badge">Food cost {pnl.foodCostPct.toFixed(1)}%</span>
            <span className="badge">Prime cost {pnl.primeCostPct.toFixed(1)}%</span>
            <span className="badge">Hoà vốn {vnd(pnl.breakEvenRevenue)}</span>
            {pnl.laborProvisional ? <span className="badge b-warn">Nhân sự tạm tính</span> : <span className="badge">Nhân sự đã chốt</span>}
          </div>
          <table>
            <thead><tr><th>Dòng</th><th>Khoản mục</th><th>Số tiền</th><th>%</th></tr></thead>
            <tbody>
              {pnl.lines.map((l) => (
                <tr key={l.line}>
                  <td>{l.line}</td>
                  <td>{l.name}{l.line === 6 ? ` (${pnl.laborLabel || (pnl.laborProvisional ? 'tạm tính' : 'đã chốt')})` : ''}</td>
                  <td className="font-extrabold">{vnd(l.amount)}</td>
                  <td>{l.pct.toFixed(1)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {chain && (
        <section className="card p-6">
          <h3 className="font-extrabold text-lg mb-3">Toàn chuỗi & so sánh chi nhánh</h3>
          <div className="mb-3 font-extrabold">Lợi nhuận ròng chuỗi: {vnd(chain.lines[9]?.amount ?? 0)}</div>
          {(chain.branches ?? []).map((b) => (
            <div key={b.branchId} className="py-2 border-b" style={{ borderColor: 'var(--line)' }}>
              {b.name}: {vnd(b.netProfit)} · biên {b.marginPct.toFixed(1)}%
            </div>
          ))}
        </section>
      )}
    </AdminShell>
  );
}
