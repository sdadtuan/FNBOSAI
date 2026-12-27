'use client';

import { FormEvent, useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api, vnd } from '@/lib/api';

type Branch = { id: string; name: string };
type Cost = { id: string; name: string; amount: number; allocationMethod: string; startPeriod: string };

export default function FixedCostsPage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [rows, setRows] = useState<Cost[]>([]);
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const [form, setForm] = useState({ name: 'Mặt bằng chuỗi', amount: 10000000, startPeriod: new Date().toISOString().slice(0, 7), ratioQ1: 0.6 });

  async function load() {
    try {
      const [br, costs] = await Promise.all([api<Branch[]>('/branches'), api<Cost[]>('/finance/fixed-costs')]);
      setBranches(br);
      setRows(costs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được chi phí cố định');
    }
  }

  useEffect(() => { void load(); }, []);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      const ratios = branches.slice(0, 2).map((b, i) => ({
        branchId: b.id,
        ratio: i === 0 ? form.ratioQ1 : 1 - form.ratioQ1,
      }));
      await api('/finance/fixed-costs', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name,
          amount: form.amount,
          frequency: 'MONTHLY',
          allocationMethod: 'FIXED_RATIO',
          ratios,
          startPeriod: form.startPeriod,
        }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không lưu được chi phí');
    }
  }

  async function generate() {
    setError('');
    try {
      const res = await api<{ created: number; period: string }>('/finance/fixed-costs/generate', {
        method: 'POST',
        body: JSON.stringify({ period }),
      });
      setOk(`Kỳ ${res.period}: sinh ${res.created} phiếu`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không sinh được chi phí');
    }
  }

  return (
    <AdminShell title="Chi phí cố định">
      {error && <div className="badge b-danger mb-3">{error}</div>}
      {ok && <div className="badge mb-3">{ok}</div>}
      <div className="grid lg:grid-cols-[1.4fr_.8fr] gap-5">
        <section className="card p-6">
          <table>
            <thead><tr><th>Tên</th><th>Số tiền</th><th>Phân bổ</th><th>Từ kỳ</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="font-extrabold">{r.name}</td>
                  <td>{vnd(Number(r.amount))}</td>
                  <td>{r.allocationMethod}</td>
                  <td>{r.startPeriod}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex gap-2 mt-4">
            <input className="input max-w-[160px]" value={period} onChange={(e) => setPeriod(e.target.value)} />
            <button className="btn btn-primary" type="button" onClick={() => void generate()}>Sinh theo kỳ</button>
          </div>
        </section>
        <form onSubmit={onCreate} className="card p-6 flex flex-col gap-3">
          <h3 className="font-extrabold text-lg">Khai báo chi phí</h3>
          <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input className="input" type="number" value={form.amount} onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })} />
          <input className="input" value={form.startPeriod} onChange={(e) => setForm({ ...form, startPeriod: e.target.value })} />
          <label className="text-sm font-bold">Tỷ lệ chi nhánh đầu tiên</label>
          <input className="input" type="number" step="0.1" value={form.ratioQ1} onChange={(e) => setForm({ ...form, ratioQ1: Number(e.target.value) })} />
          <button className="btn btn-primary">Lưu chi phí</button>
        </form>
      </div>
    </AdminShell>
  );
}
