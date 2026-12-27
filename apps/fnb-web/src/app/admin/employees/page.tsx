'use client';

import { FormEvent, useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api } from '@/lib/api';

type Branch = { id: string; name: string };
type Employee = {
  id: string;
  fullName: string;
  email?: string;
  roleCode: string;
  isActive: boolean;
  pinLockedUntil?: string | null;
  employeeBranches: { branchId: string }[];
};

const ROLES = ['SUPER_ADMIN', 'OWNER', 'CHAIN_MANAGER', 'BRANCH_MANAGER', 'CASHIER', 'BARISTA', 'WAREHOUSE', 'ACCOUNTANT_HR'];

export default function EmployeesPage() {
  const [rows, setRows] = useState<Employee[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ fullName: '', email: '', password: 'Owner@123', pin: '123456', roleCode: 'CASHIER', branchId: '' });

  async function load() {
    try {
      const [emps, br] = await Promise.all([api<Employee[]>('/employees'), api<Branch[]>('/branches')]);
      setRows(emps);
      setBranches(br);
      if (!form.branchId && br[0]) setForm((f) => ({ ...f, branchId: br[0].id }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được nhân viên');
    }
  }

  useEffect(() => { load(); }, []);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api('/employees', {
        method: 'POST',
        body: JSON.stringify({
          fullName: form.fullName,
          email: form.email,
          password: form.password,
          pin: form.pin,
          roleCode: form.roleCode,
          branchIds: [form.branchId],
        }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tạo được nhân viên');
    }
  }

  async function changeRole(id: string, roleCode: string) {
    await api(`/employees/${id}/role`, { method: 'PATCH', body: JSON.stringify({ roleCode }) });
    await load();
  }

  async function resetPin(id: string) {
    const pin = prompt('Nhập PIN mới (4-6 số)');
    if (!pin) return;
    await api(`/employees/${id}/reset-pin`, { method: 'POST', body: JSON.stringify({ pin }) });
    await load();
  }

  async function unlock(id: string) {
    await api(`/employees/${id}/unlock-pin`, { method: 'POST' });
    await load();
  }

  return (
    <AdminShell title="Nhân viên, phân quyền & PIN">
      {error && <div className="badge b-danger mb-4">{error}</div>}
      <div className="grid lg:grid-cols-[1.5fr_.8fr] gap-5">
        <section className="card p-6 overflow-auto" style={{ background: 'var(--p-lav)', boxShadow: 'none' }}>
          <table>
            <thead><tr><th>Họ tên</th><th>Email</th><th>Vai trò</th><th>PIN</th><th></th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="font-extrabold">{r.fullName}</td>
                  <td>{r.email}</td>
                  <td>
                    <select className="input" value={r.roleCode} onChange={(e) => changeRole(r.id, e.target.value)}>
                      {ROLES.map((role) => <option key={role}>{role}</option>)}
                    </select>
                  </td>
                  <td>
                    {r.pinLockedUntil && new Date(r.pinLockedUntil) > new Date()
                      ? <span className="badge b-danger">Đang khoá</span>
                      : <span className="badge b-ok">Sẵn sàng</span>}
                  </td>
                  <td className="flex gap-2">
                    <button className="btn btn-ghost" onClick={() => resetPin(r.id)}>Reset PIN</button>
                    <button className="btn btn-ghost" onClick={() => unlock(r.id)}>Mở khoá</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <form onSubmit={onCreate} className="card p-6 flex flex-col gap-3">
          <h3 className="font-extrabold text-lg">Thêm nhân viên</h3>
          <input className="input" placeholder="Họ tên" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
          <input className="input" placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <input className="input" placeholder="Mật khẩu" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          <input className="input" placeholder="PIN" value={form.pin} onChange={(e) => setForm({ ...form, pin: e.target.value })} />
          <select className="input" value={form.roleCode} onChange={(e) => setForm({ ...form, roleCode: e.target.value })}>
            {ROLES.map((role) => <option key={role}>{role}</option>)}
          </select>
          <select className="input" value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })}>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <button className="btn btn-primary">Lưu nhân viên</button>
        </form>
      </div>
    </AdminShell>
  );
}
