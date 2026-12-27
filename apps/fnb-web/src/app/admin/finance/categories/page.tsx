'use client';

import { FormEvent, useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api } from '@/lib/api';

type Category = { id: string; name: string; type: string; pnlLine: string; isActive: boolean };

export default function CategoriesPage() {
  const [rows, setRows] = useState<Category[]>([]);
  const [form, setForm] = useState({ name: '', type: 'EXPENSE', pnlLine: 'OPEX' });
  const [error, setError] = useState('');

  async function load() {
    try {
      setRows(await api<Category[]>('/finance/categories'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được khoản mục');
    }
  }

  useEffect(() => { void load(); }, []);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api('/finance/categories', { method: 'POST', body: JSON.stringify(form) });
      setForm({ name: '', type: 'EXPENSE', pnlLine: 'OPEX' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tạo được khoản mục');
    }
  }

  return (
    <AdminShell title="Khoản mục">
      <div className="grid lg:grid-cols-[1.4fr_.8fr] gap-5">
        <section className="card p-6">
          <table>
            <thead><tr><th>Tên</th><th>Loại</th><th>Dòng P&L</th><th>Trạng thái</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="font-extrabold">{r.name}</td>
                  <td>{r.type === 'INCOME' ? 'Thu' : 'Chi'}</td>
                  <td>{r.pnlLine}</td>
                  <td>{r.isActive ? 'Đang dùng' : 'Ngừng'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <form onSubmit={onCreate} className="card p-6 flex flex-col gap-3">
          <h3 className="font-extrabold text-lg">Thêm khoản mục</h3>
          <input className="input" placeholder="Tên khoản mục" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <select className="input" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
            <option value="INCOME">Thu</option>
            <option value="EXPENSE">Chi</option>
          </select>
          <select className="input" value={form.pnlLine} onChange={(e) => setForm({ ...form, pnlLine: e.target.value })}>
            <option value="OTHER">Thu nhập / chi phí khác</option>
            <option value="COGS">Giá vốn</option>
            <option value="LABOR">Nhân sự</option>
            <option value="OPEX">Vận hành</option>
          </select>
          {error && <div className="badge b-danger">{error}</div>}
          <button className="btn btn-primary">Lưu khoản mục</button>
        </form>
      </div>
    </AdminShell>
  );
}
