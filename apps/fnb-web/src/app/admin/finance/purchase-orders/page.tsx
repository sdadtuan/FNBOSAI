'use client';

import { FormEvent, useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api } from '@/lib/api';

type Branch = { id: string; name: string };
type Supplier = { id: string; name: string };
type Ingredient = { id: string; name: string; baseUnit: string };
type Po = { id: string; status: string; supplier: { name: string }; lines: { qty: number; unitName: string }[] };

export default function PurchaseOrdersPage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [rows, setRows] = useState<Po[]>([]);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ branchId: '', supplierId: '', ingredientId: '', qty: 1, unitName: 'G', unitCost: 1000 });

  async function load() {
    try {
      const [br, s, ings, pos] = await Promise.all([
        api<Branch[]>('/branches'),
        api<Supplier[]>('/finance/suppliers'),
        api<Ingredient[]>('/inventory/ingredients'),
        api<Po[]>('/inventory/purchase-orders'),
      ]);
      setBranches(br);
      setSuppliers(s);
      setIngredients(ings);
      setRows(pos);
      setForm((f) => ({
        ...f,
        branchId: f.branchId || br[0]?.id || '',
        supplierId: f.supplierId || s[0]?.id || '',
        ingredientId: f.ingredientId || ings[0]?.id || '',
        unitName: f.unitName || ings[0]?.baseUnit || 'G',
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được đơn mua');
    }
  }

  useEffect(() => { void load(); }, []);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api('/inventory/purchase-orders', {
        method: 'POST',
        body: JSON.stringify({
          branchId: form.branchId,
          supplierId: form.supplierId,
          lines: [{ ingredientId: form.ingredientId, qty: form.qty, unitName: form.unitName, unitCost: form.unitCost }],
        }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tạo được đơn mua');
    }
  }

  return (
    <AdminShell title="Đơn mua">
      {error && <div className="badge b-danger mb-3">{error}</div>}
      <div className="grid lg:grid-cols-[1.4fr_.8fr] gap-5">
        <section className="card p-6">
          {rows.map((r) => (
            <div key={r.id} className="py-3 border-b flex justify-between" style={{ borderColor: 'var(--line)' }}>
              <div>
                <b>{r.supplier.name}</b> · {r.status} · {r.lines.length} dòng
              </div>
              {r.status !== 'RECEIVED' && (
                <button className="btn" onClick={() => api(`/inventory/purchase-orders/${r.id}/receive`, { method: 'POST', body: JSON.stringify({ unpaid: true }) }).then(load)}>Nhận hàng</button>
              )}
            </div>
          ))}
        </section>
        <form onSubmit={onCreate} className="card p-6 flex flex-col gap-3">
          <h3 className="font-extrabold text-lg">Tạo đơn mua</h3>
          <select className="input" value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })}>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <select className="input" value={form.supplierId} onChange={(e) => setForm({ ...form, supplierId: e.target.value })}>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select className="input" value={form.ingredientId} onChange={(e) => setForm({ ...form, ingredientId: e.target.value })}>
            {ingredients.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
          <input className="input" type="number" value={form.qty} onChange={(e) => setForm({ ...form, qty: Number(e.target.value) })} />
          <input className="input" value={form.unitName} onChange={(e) => setForm({ ...form, unitName: e.target.value })} />
          <input className="input" type="number" value={form.unitCost} onChange={(e) => setForm({ ...form, unitCost: Number(e.target.value) })} />
          <button className="btn btn-primary">Lưu đơn mua</button>
        </form>
      </div>
    </AdminShell>
  );
}
