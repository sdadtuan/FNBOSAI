'use client';

import { FormEvent, useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api, getUser, vnd } from '@/lib/api';

type Employee = { id: string; fullName: string; roleCode: string };
type Profile = {
  employeeId: string;
  contractType: string;
  payType: string;
  hourlyRate?: number;
  shiftRate?: number;
  monthlyRate?: number;
  allowance?: number;
  qrToken?: string;
  employee?: { fullName: string };
};

export default function ProfilesPage() {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [rows, setRows] = useState<Profile[]>([]);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    employeeId: '',
    contractType: 'FULL_TIME',
    payType: 'HOURLY',
    hourlyRate: 30000,
    shiftRate: 120000,
    monthlyRate: 8000000,
    allowance: 0,
    hiredAt: '2026-01-01',
    bankAccount: '',
  });
  const canSalary = typeof window !== 'undefined' && ['OWNER', 'ACCOUNTANT_HR'].includes(getUser()?.roleCode || '');
  const canIssueQr = canSalary;

  async function load() {
    try {
      const [emps, profiles] = await Promise.all([api<Employee[]>('/employees'), api<Profile[]>('/hrm/profiles')]);
      setEmployees(emps);
      setRows(profiles);
      setForm((f) => ({ ...f, employeeId: f.employeeId || emps[0]?.id || '' }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được hồ sơ nhân sự');
    }
  }

  useEffect(() => { void load(); }, []);

  async function onSave(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api('/hrm/profiles', { method: 'POST', body: JSON.stringify(form) });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không lưu được hồ sơ');
    }
  }

  return (
    <AdminShell title="Hồ sơ nhân sự">
      {error && <div className="badge b-danger mb-3">{error}</div>}
      <div className="grid lg:grid-cols-[1.3fr_.9fr] gap-5">
        <section className="card p-6">
          <table>
            <thead><tr><th>Nhân viên</th><th>Hợp đồng</th><th>Hình thức</th>{canSalary && <th>Đơn giá</th>}{canIssueQr && <th>QR</th>}</tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.employeeId}>
                  <td>{r.employee?.fullName}</td>
                  <td>{r.contractType === 'FULL_TIME' ? 'Toàn thời gian' : 'Bán thời gian'}</td>
                  <td>{r.payType}</td>
                  {canSalary && <td>{vnd(Number(r.hourlyRate || r.shiftRate || r.monthlyRate || 0))}</td>}
                  {canIssueQr && (
                    <td className="text-xs">
                      <button className="btn" onClick={() => api<{ qrToken: string }>(`/hrm/profiles/${r.employeeId}/qr`, { method: 'POST' }).then((res) => { setError(`QR mới: ${res.qrToken}`); void load(); }).catch((err) => setError(err instanceof Error ? err.message : 'Không cấp được QR'))}>Cấp lại QR</button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        {canSalary && (
          <section className="card p-6">
            <h3 className="font-extrabold text-lg mb-3">Cập nhật hồ sơ lương</h3>
            <form onSubmit={onSave} className="flex flex-col gap-2">
              <select className="input" value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: e.target.value })}>
                {employees.map((e) => <option key={e.id} value={e.id}>{e.fullName} · {e.roleCode}</option>)}
              </select>
              <select className="input" value={form.contractType} onChange={(e) => setForm({ ...form, contractType: e.target.value })}>
                <option value="FULL_TIME">Toàn thời gian</option>
                <option value="PART_TIME">Bán thời gian</option>
              </select>
              <select className="input" value={form.payType} onChange={(e) => setForm({ ...form, payType: e.target.value })}>
                <option value="HOURLY">Theo giờ</option>
                <option value="SHIFT">Theo ca</option>
                <option value="MONTHLY">Theo tháng</option>
              </select>
              <input className="input" type="number" value={form.hourlyRate} onChange={(e) => setForm({ ...form, hourlyRate: Number(e.target.value) })} placeholder="Lương giờ" />
              <input className="input" type="number" value={form.shiftRate} onChange={(e) => setForm({ ...form, shiftRate: Number(e.target.value) })} placeholder="Lương ca" />
              <input className="input" type="number" value={form.monthlyRate} onChange={(e) => setForm({ ...form, monthlyRate: Number(e.target.value) })} placeholder="Lương tháng" />
              <input className="input" type="number" value={form.allowance} onChange={(e) => setForm({ ...form, allowance: Number(e.target.value) })} placeholder="Phụ cấp" />
              <input className="input" value={form.bankAccount} onChange={(e) => setForm({ ...form, bankAccount: e.target.value })} placeholder="Tài khoản nhận lương" />
              <input className="input" type="date" value={form.hiredAt} onChange={(e) => setForm({ ...form, hiredAt: e.target.value })} />
              <button className="btn btn-primary">Lưu hồ sơ</button>
            </form>
          </section>
        )}
      </div>
    </AdminShell>
  );
}
