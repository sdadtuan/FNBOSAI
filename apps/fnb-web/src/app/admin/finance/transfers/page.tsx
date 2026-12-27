'use client';

import { FormEvent, useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api } from '@/lib/api';

type Branch = { id: string; name: string };
type Ingredient = { id: string; name: string };
type Transfer = { id: string; status: string; fromBranchId: string; toBranchId: string; lines: { ingredientId: string; qtyBase: number }[] };

export default function TransfersPage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [rows, setRows] = useState<Transfer[]>([]);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ fromBranchId: '', toBranchId: '', ingredientId: '', qtyBase: 1 });

  async function load() {
    try {
      const [br, ings, transfers] = await Promise.all([
        api<Branch[]>('/branches'),
        api<Ingredient[]>('/inventory/ingredients'),
        api<Transfer[]>('/inventory/transfers'),
      ]);
      setBranches(br);
      setIngredients(ings);
      setRows(transfers);
      setForm((f) => ({
        ...f,
        fromBranchId: f.fromBranchId || br[0]?.id || '',
        toBranchId: f.toBranchId || br[1]?.id || br[0]?.id || '',
        ingredientId: f.ingredientId || ings[0]?.id || '',
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được phiếu chuyển kho');
    }
  }

  useEffect(() => { void load(); }, []);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api('/inventory/transfers', {
        method: 'POST',
        body: JSON.stringify({
          fromBranchId: form.fromBranchId,
          toBranchId: form.toBranchId,
          lines: [{ ingredientId: form.ingredientId, qtyBase: form.qtyBase }],
        }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tạo được phiếu chuyển');
    }
  }

  const nameOf = (id: string) => branches.find((b) => b.id === id)?.name ?? id;

  return (
    <AdminShell title="Chuyển kho">
      {error && <div className="badge b-danger mb-3">{error}</div>}
      <div className="grid lg:grid-cols-[1.4fr_.8fr] gap-5">
        <section className="card p-6">
          {rows.map((r) => (
            <div key={r.id} className="py-3 border-b flex justify-between" style={{ borderColor: 'var(--line)' }}>
              <div>{nameOf(r.fromBranchId)} → {nameOf(r.toBranchId)} · {r.status}</div>
              {r.status === 'IN_TRANSIT' && (
                <button
                  className="btn"
                  onClick={() => api(`/inventory/transfers/${r.id}/receive`, {
                    method: 'POST',
                    body: JSON.stringify({ lines: r.lines.map((l) => ({ ingredientId: l.ingredientId, qtyBase: Number(l.qtyBase) })) }),
                  }).then(load)}
                >
                  Nhận đủ
                </button>
              )}
            </div>
          ))}
        </section>
        <form onSubmit={onCreate} className="card p-6 flex flex-col gap-3">
          <h3 className="font-extrabold text-lg">Tạo phiếu chuyển</h3>
          <select className="input" value={form.fromBranchId} onChange={(e) => setForm({ ...form, fromBranchId: e.target.value })}>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <select className="input" value={form.toBranchId} onChange={(e) => setForm({ ...form, toBranchId: e.target.value })}>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <select className="input" value={form.ingredientId} onChange={(e) => setForm({ ...form, ingredientId: e.target.value })}>
            {ingredients.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
          <input className="input" type="number" value={form.qtyBase} onChange={(e) => setForm({ ...form, qtyBase: Number(e.target.value) })} />
          <button className="btn btn-primary">Xuất chuyển kho</button>
        </form>
      </div>
    </AdminShell>
  );
}
