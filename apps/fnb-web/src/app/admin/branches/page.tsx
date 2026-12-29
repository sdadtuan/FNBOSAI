'use client';

import { FormEvent, useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api } from '@/lib/api';

type Branch = {
  id: string;
  code: string;
  name: string;
  address?: string;
  phone?: string;
  status: string;
  posServiceMode?: 'PREPAID' | 'POSTPAID';
};

export default function BranchesPage() {
  const [rows, setRows] = useState<Branch[]>([]);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ code: '', name: '', address: '', phone: '' });

  async function load() {
    try {
      const list = await api<Branch[]>('/branches');
      const detailed = await Promise.all(
        list.map(async (b) => {
          const row = await api<Branch>(`/branches/${b.id}`);
          return { ...b, posServiceMode: row.posServiceMode ?? 'PREPAID' };
        }),
      );
      setRows(detailed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được chi nhánh');
    }
  }

  async function setPosMode(id: string, posServiceMode: 'PREPAID' | 'POSTPAID') {
    await api(`/branches/${id}/pos-settings`, {
      method: 'PATCH',
      body: JSON.stringify({ posServiceMode }),
    });
    await load();
  }

  useEffect(() => { load(); }, []);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api('/branches', { method: 'POST', body: JSON.stringify(form) });
      setForm({ code: '', name: '', address: '', phone: '' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tạo được chi nhánh');
    }
  }

  async function deactivate(id: string) {
    await api(`/branches/${id}`, { method: 'DELETE' });
    await load();
  }

  return (
    <AdminShell title="Chi nhánh">
      <div className="grid lg:grid-cols-[1.4fr_.8fr] gap-5">
        <section className="card p-6" style={{ background: 'var(--p-sky)', boxShadow: 'none' }}>
          <table>
            <thead><tr><th>Mã</th><th>Tên</th><th>Địa chỉ</th><th>POS</th><th>Trạng thái</th><th></th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="font-extrabold">{r.code}</td>
                  <td>{r.name}</td>
                  <td>{r.address}</td>
                  <td>
                    <select
                      className="input"
                      value={r.posServiceMode ?? 'PREPAID'}
                      onChange={(e) => setPosMode(r.id, e.target.value as 'PREPAID' | 'POSTPAID')}
                      disabled={r.status !== 'ACTIVE'}
                    >
                      <option value="PREPAID">Trả trước (cafe)</option>
                      <option value="POSTPAID">Trả sau (nhà hàng)</option>
                    </select>
                  </td>
                  <td><span className={`badge ${r.status === 'ACTIVE' ? 'b-ok' : 'b-neutral'}`}>{r.status === 'ACTIVE' ? 'Hoạt động' : 'Ngừng'}</span></td>
                  <td>{r.status === 'ACTIVE' && <button className="btn btn-ghost" onClick={() => deactivate(r.id)}>Ngừng</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <form onSubmit={onCreate} className="card p-6 flex flex-col gap-3">
          <h3 className="font-extrabold text-lg">Thêm chi nhánh</h3>
          <input className="input" placeholder="Mã chi nhánh" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
          <input className="input" placeholder="Tên chi nhánh" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input className="input" placeholder="Địa chỉ" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          <input className="input" placeholder="Điện thoại" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          {error && <div className="badge b-danger">{error}</div>}
          <button className="btn btn-primary">Lưu chi nhánh</button>
        </form>
      </div>
    </AdminShell>
  );
}
