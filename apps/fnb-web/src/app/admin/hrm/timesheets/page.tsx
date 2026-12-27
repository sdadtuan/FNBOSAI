'use client';

import { useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api } from '@/lib/api';

type Branch = { id: string; name: string };
type Sheet = {
  id: string;
  period: string;
  status: string;
  lines: { employeeId: string; workHours: number; shiftCount: number; overtimeHours: number; lateMinutes: number; earlyMinutes: number }[];
};

export default function TimesheetsPage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState('');
  const [period, setPeriod] = useState('2026-08');
  const [rows, setRows] = useState<Sheet[]>([]);
  const [error, setError] = useState('');
  const [adjustments, setAdjustments] = useState<{ id: string; employeeId: string; workDate: string; reason: string; status: string }[]>([]);

  async function load(bid = branchId, p = period) {
    try {
      const br = await api<Branch[]>('/branches');
      setBranches(br);
      const next = bid || br[0]?.id || '';
      setBranchId(next);
      if (next) setRows(await api<Sheet[]>(`/hrm/timesheets?branchId=${next}&period=${p}`));
      setAdjustments(await api('/hrm/attendance/adjustments'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được bảng công');
    }
  }

  useEffect(() => { void load(); }, []);

  async function generate() {
    setError('');
    try {
      await api('/hrm/timesheets/generate', { method: 'POST', body: JSON.stringify({ branchId, period }) });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tạo được bảng công');
    }
  }

  async function approve(id: string) {
    await api(`/hrm/timesheets/${id}/approve`, { method: 'POST' });
    await load();
  }

  return (
    <AdminShell title="Bảng công">
      {error && <div className="badge b-danger mb-3">{error}</div>}
      <div className="flex flex-wrap gap-2 mb-5">
        <select className="input max-w-xs" value={branchId} onChange={(e) => { setBranchId(e.target.value); void load(e.target.value, period); }}>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <input className="input max-w-[160px]" value={period} onChange={(e) => setPeriod(e.target.value)} />
        <button className="btn" onClick={() => void load()}>Xem</button>
        <button className="btn btn-primary" onClick={() => void generate()}>Tổng hợp kỳ</button>
      </div>
      {rows.map((sheet) => (
        <section key={sheet.id} className="card p-6 mb-5">
          <div className="flex justify-between mb-3">
            <b>{sheet.period} · {sheet.status === 'APPROVED' ? 'Đã duyệt' : 'Nháp'}</b>
            {sheet.status !== 'APPROVED' && <button className="btn btn-primary" onClick={() => void approve(sheet.id)}>Duyệt bảng công</button>}
          </div>
          <table>
            <thead><tr><th>Nhân viên</th><th>Giờ</th><th>Ca</th><th>Tăng ca</th><th>Trễ</th><th>Sớm</th><th>Nghỉ</th></tr></thead>
            <tbody>
              {sheet.lines.map((l) => (
                <tr key={l.employeeId}>
                  <td>{l.employeeId.slice(0, 8)}</td>
                  <td>{Number(l.workHours)}</td>
                  <td>{l.shiftCount}</td>
                  <td>{Number(l.overtimeHours)}</td>
                  <td>{l.lateMinutes}</td>
                  <td>{l.earlyMinutes}</td>
                  <td>{Number((l as { absenceDays?: number }).absenceDays ?? 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
      <section className="card p-6">
        <h3 className="font-extrabold mb-3">Yêu cầu bổ sung công</h3>
        {adjustments.map((a) => (
          <div key={a.id} className="flex justify-between py-2 border-b" style={{ borderColor: 'var(--line)' }}>
            <span>{a.workDate.slice(0, 10)} · {a.reason} · {a.status}</span>
            {a.status !== 'APPROVED' && <button className="btn" onClick={() => api(`/hrm/attendance/adjustments/${a.id}/approve`, { method: 'POST' }).then(() => load())}>Duyệt</button>}
          </div>
        ))}
      </section>
    </AdminShell>
  );
}
