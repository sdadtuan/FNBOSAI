'use client';

import { FormEvent, useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api, vnd } from '@/lib/api';

type Branch = { id: string; name: string };
type Category = { id: string; name: string };
type Entry = {
  id: string;
  amount: number;
  direction: string;
  status: string;
  occurredAt: string;
  note?: string;
  category: { name: string };
};

export default function CashbookPage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [cats, setCats] = useState<Category[]>([]);
  const [rows, setRows] = useState<Entry[]>([]);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    branchId: '',
    categoryId: '',
    direction: 'OUT',
    amount: 0,
    occurredAt: new Date().toISOString().slice(0, 10),
    note: '',
    cashAccountType: 'CASH',
  });

  async function load() {
    try {
      const [br, categories, entries] = await Promise.all([
        api<Branch[]>('/branches'),
        api<Category[]>('/finance/categories'),
        api<Entry[]>('/finance/cashbook'),
      ]);
      setBranches(br);
      setCats(categories);
      setRows(entries);
      setForm((f) => ({
        ...f,
        branchId: f.branchId || br[0]?.id || '',
        categoryId: f.categoryId || categories[0]?.id || '',
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được sổ thu–chi');
    }
  }

  useEffect(() => { void load(); }, []);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api('/finance/cashbook', { method: 'POST', body: JSON.stringify(form) });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tạo được phiếu');
    }
  }

  return (
    <AdminShell title="Sổ thu–chi">
      {error && <div className="badge b-danger mb-3">{error}</div>}
      <div className="grid lg:grid-cols-[1.4fr_.8fr] gap-5">
        <section className="card p-6">
          <table>
            <thead><tr><th>Ngày</th><th>Khoản mục</th><th>Chiều</th><th>Số tiền</th><th>Trạng thái</th><th></th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.occurredAt.slice(0, 10)}</td>
                  <td>{r.category.name}</td>
                  <td>{r.direction === 'IN' ? 'Thu' : 'Chi'}</td>
                  <td>{vnd(Number(r.amount))}</td>
                  <td>{r.status}</td>
                  <td className="flex gap-2">
                    {r.status === 'DRAFT' && <button className="btn" onClick={() => api(`/finance/cashbook/${r.id}/approve`, { method: 'POST' }).then(load)}>Duyệt</button>}
                    {r.status === 'APPROVED' && <button className="btn btn-ghost" onClick={() => api(`/finance/cashbook/${r.id}/reverse`, { method: 'POST', body: JSON.stringify({ reason: 'Đảo phiếu' }) }).then(load)}>Đảo</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <form onSubmit={onCreate} className="card p-6 flex flex-col gap-3">
          <h3 className="font-extrabold text-lg">Lập phiếu</h3>
          <select className="input" value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })}>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <select className="input" value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
            {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select className="input" value={form.direction} onChange={(e) => setForm({ ...form, direction: e.target.value })}>
            <option value="IN">Thu</option>
            <option value="OUT">Chi</option>
          </select>
          <input className="input" type="number" value={form.amount} onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })} />
          <input className="input" type="date" value={form.occurredAt} onChange={(e) => setForm({ ...form, occurredAt: e.target.value })} />
          <select className="input" value={form.cashAccountType} onChange={(e) => setForm({ ...form, cashAccountType: e.target.value })}>
            <option value="CASH">Tiền mặt</option>
            <option value="BANK">Ngân hàng</option>
            <option value="QR">QR</option>
          </select>
          <input className="input" placeholder="Ghi chú" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          <button className="btn btn-primary">Lưu nháp</button>
        </form>
      </div>
    </AdminShell>
  );
}
