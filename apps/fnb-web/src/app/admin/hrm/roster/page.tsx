'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api } from '@/lib/api';

type Branch = { id: string; name: string };
type Employee = { id: string; fullName: string };
type Template = { id: string; name: string; startTime: string; endTime: string };
type Assignment = { id: string; workDate: string; employeeId?: string; employee: { fullName: string }; shiftTemplate: Template };

function weekStart(d = new Date()) {
  const x = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = x.getUTCDay() || 7;
  x.setUTCDate(x.getUTCDate() - day + 1);
  return x.toISOString().slice(0, 10);
}

export default function RosterPage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [rows, setRows] = useState<Assignment[]>([]);
  const [branchId, setBranchId] = useState('');
  const [from, setFrom] = useState(weekStart());
  const [error, setError] = useState('');
  const [tpl, setTpl] = useState({ name: 'Sáng', startTime: '08:00', endTime: '12:00' });
  const [assign, setAssign] = useState({ employeeId: '', shiftTemplateId: '', workDate: weekStart() });
  const [warnings, setWarnings] = useState<string[]>([]);
  const [swap, setSwap] = useState({ assignmentId: '', withAssignmentId: '' });

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => {
    const d = new Date(`${from}T00:00:00.000Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return d.toISOString().slice(0, 10);
  }), [from]);

  async function load(nextBranch = branchId, nextFrom = from) {
    try {
      const [br, emps] = await Promise.all([api<Branch[]>('/branches'), api<Employee[]>('/employees')]);
      setBranches(br);
      setEmployees(emps);
      const bid = nextBranch || br[0]?.id || '';
      setBranchId(bid);
      if (!bid) return;
      const to = days[6] || nextFrom;
      const [tps, roster] = await Promise.all([
        api<Template[]>(`/hrm/shift-templates?branchId=${bid}`),
        api<Assignment[]>(`/hrm/rosters?branchId=${bid}&from=${nextFrom}&to=${to}`),
      ]);
      setTemplates(tps);
      setRows(roster);
      setAssign((a) => ({ ...a, employeeId: a.employeeId || emps[0]?.id || '', shiftTemplateId: a.shiftTemplateId || tps[0]?.id || '' }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được lịch ca');
    }
  }

  useEffect(() => { void load(); }, []);

  async function createTemplate(e: FormEvent) {
    e.preventDefault();
    await api('/hrm/shift-templates', { method: 'POST', body: JSON.stringify({ ...tpl, branchId }) });
    await load();
  }

  async function saveAssign(e: FormEvent) {
    e.preventDefault();
    const res = await api<{ warnings?: string[] }>('/hrm/rosters', {
      method: 'POST',
      body: JSON.stringify({ branchId, workDate: assign.workDate, assignments: [{ employeeId: assign.employeeId, shiftTemplateId: assign.shiftTemplateId }] }),
    });
    setWarnings(res.warnings ?? []);
    await load();
  }

  async function swapShift(e: FormEvent) {
    e.preventDefault();
    await api('/hrm/rosters/swap', { method: 'POST', body: JSON.stringify(swap) });
    await load();
  }

  async function copyWeek() {
    const next = new Date(`${from}T00:00:00.000Z`);
    next.setUTCDate(next.getUTCDate() + 7);
    await api('/hrm/rosters/copy-week', { method: 'POST', body: JSON.stringify({ branchId, fromWeekStart: from, toWeekStart: next.toISOString().slice(0, 10) }) });
    setFrom(next.toISOString().slice(0, 10));
    await load(branchId, next.toISOString().slice(0, 10));
  }

  return (
    <AdminShell title="Lịch ca tuần">
      {error && <div className="badge b-danger mb-3">{error}</div>}
      {warnings.map((w) => <div key={w} className="badge b-warn mb-2">{w}</div>)}
      <div className="flex flex-wrap gap-2 mb-5">
        <select className="input max-w-xs" value={branchId} onChange={(e) => { setBranchId(e.target.value); void load(e.target.value, from); }}>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <input className="input max-w-[180px]" type="date" value={from} onChange={(e) => { setFrom(e.target.value); void load(branchId, e.target.value); }} />
        <button className="btn" onClick={() => void copyWeek()}>Sao chép tuần sau</button>
      </div>
      <section className="card p-6 mb-5 overflow-x-auto">
        <table>
          <thead><tr>{days.map((d) => <th key={d}>{d.slice(5)}</th>)}</tr></thead>
          <tbody>
            <tr>
              {days.map((d) => (
                <td key={d} className="align-top">
                  {rows.filter((r) => r.workDate.slice(0, 10) === d).map((r) => (
                    <div key={r.id} className="text-xs mb-1">{r.employee.fullName}<br />{r.shiftTemplate.name} {r.shiftTemplate.startTime}</div>
                  ))}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </section>
      <div className="grid lg:grid-cols-2 gap-5">
        <form onSubmit={createTemplate} className="card p-6 flex flex-col gap-2">
          <h3 className="font-extrabold">Mẫu ca</h3>
          <input className="input" value={tpl.name} onChange={(e) => setTpl({ ...tpl, name: e.target.value })} />
          <input className="input" value={tpl.startTime} onChange={(e) => setTpl({ ...tpl, startTime: e.target.value })} />
          <input className="input" value={tpl.endTime} onChange={(e) => setTpl({ ...tpl, endTime: e.target.value })} />
          <button className="btn btn-primary">Thêm mẫu ca</button>
        </form>
        <form onSubmit={saveAssign} className="card p-6 flex flex-col gap-2">
          <h3 className="font-extrabold">Xếp ca</h3>
          <select className="input" value={assign.employeeId} onChange={(e) => setAssign({ ...assign, employeeId: e.target.value })}>
            {employees.map((e) => <option key={e.id} value={e.id}>{e.fullName}</option>)}
          </select>
          <select className="input" value={assign.shiftTemplateId} onChange={(e) => setAssign({ ...assign, shiftTemplateId: e.target.value })}>
            {templates.map((t) => <option key={t.id} value={t.id}>{t.name} {t.startTime}-{t.endTime}</option>)}
          </select>
          <input className="input" type="date" value={assign.workDate} onChange={(e) => setAssign({ ...assign, workDate: e.target.value })} />
          <button className="btn btn-primary">Gán ca</button>
        </form>
        <form onSubmit={swapShift} className="card p-6 flex flex-col gap-2 lg:col-span-2">
          <h3 className="font-extrabold">Đổi ca</h3>
          <select className="input" value={swap.assignmentId} onChange={(e) => setSwap({ ...swap, assignmentId: e.target.value })}>
            <option value="">Ca thứ nhất</option>
            {rows.map((r) => <option key={r.id} value={r.id}>{r.workDate.slice(0, 10)} · {r.employee.fullName} · {r.shiftTemplate.name}</option>)}
          </select>
          <select className="input" value={swap.withAssignmentId} onChange={(e) => setSwap({ ...swap, withAssignmentId: e.target.value })}>
            <option value="">Ca thứ hai</option>
            {rows.map((r) => <option key={r.id} value={r.id}>{r.workDate.slice(0, 10)} · {r.employee.fullName} · {r.shiftTemplate.name}</option>)}
          </select>
          <button className="btn">Đổi ca giữa hai nhân viên</button>
        </form>
      </div>
    </AdminShell>
  );
}
