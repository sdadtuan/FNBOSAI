'use client';

import { useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api, getUser, vnd } from '@/lib/api';

type Branch = { id: string; name: string };
type Run = {
  id: string;
  period: string;
  status: string;
  laborCost: number;
  lines: { employeeId: string; basePay: number; overtimePay: number; allowance: number; bonus: number; penalty: number; advance: number; netPay: number }[];
};

export default function PayrollPage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState('');
  const [period, setPeriod] = useState('2026-08');
  const [rows, setRows] = useState<Run[]>([]);
  const [error, setError] = useState('');
  const [advance, setAdvance] = useState({ employeeId: '', amount: 0 });
  const [advanceKey, setAdvanceKey] = useState('');
  const [advancing, setAdvancing] = useState(false);
  const [bonuses, setBonuses] = useState<Record<string, number>>({});
  const [employees, setEmployees] = useState<{ id: string; fullName: string }[]>([]);
  const isOwner = typeof window !== 'undefined' && getUser()?.roleCode === 'OWNER';

  async function load(bid = branchId, p = period) {
    try {
      const br = await api<Branch[]>('/branches');
      setBranches(br);
      setEmployees(await api<Array<{ id: string; fullName: string }>>('/employees').catch(() => []));
      const next = bid || br[0]?.id || '';
      setBranchId(next);
      if (next) setRows(await api<Run[]>(`/hrm/payroll?branchId=${next}&period=${p}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được bảng lương');
    }
  }

  useEffect(() => { void load(); }, []);

  async function compute() {
    setError('');
    try {
      await api('/hrm/payroll/compute', {
        method: 'POST',
        body: JSON.stringify({
          branchId,
          period,
          bonuses: Object.entries(bonuses).filter(([, amount]) => amount).map(([employeeId, amount]) => ({ employeeId, amount })),
        }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tính được lương');
    }
  }

  return (
    <AdminShell title="Bảng lương">
      {error && <div className="badge b-danger mb-3">{error}</div>}
      <div className="flex flex-wrap gap-2 mb-5">
        <select className="input max-w-xs" value={branchId} onChange={(e) => { setBranchId(e.target.value); void load(e.target.value, period); }}>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <input className="input max-w-[160px]" value={period} onChange={(e) => setPeriod(e.target.value)} />
        <button className="btn" onClick={() => void load()}>Xem</button>
        <button className="btn btn-primary" onClick={() => void compute()}>Tính lương</button>
      </div>
      <section className="card p-6 mb-5">
        <h3 className="font-extrabold mb-3">Thưởng khi tính lương</h3>
        {employees.map((e) => (
          <label key={e.id} className="flex gap-2 items-center mb-2">
            <span className="min-w-[160px]">{e.fullName}</span>
            <input className="input max-w-[140px]" type="number" value={bonuses[e.id] ?? ''} onChange={(ev) => setBonuses({ ...bonuses, [e.id]: Number(ev.target.value) })} placeholder="Thưởng" />
          </label>
        ))}
      </section>
      <section className="card p-6 mb-5 flex flex-wrap gap-2">
        <input className="input max-w-xs" placeholder="Mã nhân viên tạm ứng" value={advance.employeeId} onChange={(e) => setAdvance({ ...advance, employeeId: e.target.value })} />
        <input className="input max-w-[140px]" type="number" value={advance.amount} onChange={(e) => setAdvance({ ...advance, amount: Number(e.target.value) })} />
        <button className="btn" disabled={advancing} onClick={() => {
          if (advancing) return;
          const key = advanceKey || crypto.randomUUID();
          setAdvanceKey(key);
          setAdvancing(true);
          void api('/hrm/advances', { method: 'POST', body: JSON.stringify({ employeeId: advance.employeeId, branchId, amount: advance.amount, cashAccountType: 'CASH', period, idempotencyKey: key }) })
            .then(() => { setAdvanceKey(''); return load(); })
            .catch((err) => setError(err instanceof Error ? err.message : 'Không tạm ứng được'))
            .finally(() => setAdvancing(false));
        }}>Tạm ứng</button>
      </section>
      {rows.map((run) => (
        <section key={run.id} className="card p-6 mb-5">
          <div className="flex flex-wrap gap-2 justify-between mb-3">
            <b>{run.period} · {run.status} · quỹ lương {vnd(Number(run.laborCost))}</b>
            <div className="flex gap-2">
              {run.status === 'DRAFT' && <button className="btn" onClick={() => api(`/hrm/payroll/${run.id}/submit`, { method: 'POST' }).then(() => load())}>Trình duyệt</button>}
              {isOwner && run.status !== 'LOCKED' && <button className="btn btn-primary" onClick={() => api(`/hrm/payroll/${run.id}/lock`, { method: 'POST' }).then(() => load())}>Chốt lương</button>}
              {run.status === 'LOCKED' && <button className="btn" onClick={() => api(`/hrm/payroll/${run.id}/pay`, { method: 'POST', body: JSON.stringify({ cashAccountType: 'BANK' }) }).then(() => load())}>Trả lương còn lại</button>}
              {run.status === 'LOCKED' && <button className="btn" onClick={() => api(`/hrm/payroll/${run.id}/payslips`).then((rows) => setError(`Đã phát hành ${(rows as unknown[]).length} phiếu lương`))}>Phiếu lương</button>}
            </div>
          </div>
          <table>
            <thead><tr><th>NV</th><th>Lương</th><th>Tăng ca</th><th>PC</th><th>Thưởng</th><th>Phạt</th><th>Tạm ứng</th><th>Thực trả</th></tr></thead>
            <tbody>
              {run.lines.map((l) => (
                <tr key={l.employeeId}>
                  <td>{l.employeeId.slice(0, 8)}</td>
                  <td>{vnd(Number(l.basePay))}</td>
                  <td>{vnd(Number(l.overtimePay))}</td>
                  <td>{vnd(Number(l.allowance))}</td>
                  <td>{vnd(Number(l.bonus))}</td>
                  <td>{vnd(Number(l.penalty))}</td>
                  <td>{vnd(Number(l.advance))}</td>
                  <td className="font-extrabold">{vnd(Number(l.netPay))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </AdminShell>
  );
}
