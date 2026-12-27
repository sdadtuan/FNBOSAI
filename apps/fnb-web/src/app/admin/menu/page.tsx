'use client';

import { FormEvent, useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api, vnd } from '@/lib/api';

type Category = { id: string; name: string };
type Variant = { id: string; name: string; price: number };
type Item = {
  id: string;
  sku: string;
  name: string;
  category: Category;
  variants: Variant[];
  isActive: boolean;
};
type Branch = { id: string; name: string };
type PriceRow = { id: string; branchId: string; menuItemId: string; variantId?: string | null; price?: number | null; isAvailable: boolean };

export default function MenuPage() {
  const [items, setItems] = useState<Item[]>([]);
  const [cats, setCats] = useState<Category[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [prices, setPrices] = useState<PriceRow[]>([]);
  const [branchId, setBranchId] = useState('');
  const [error, setError] = useState('');
  const [form, setForm] = useState({ categoryId: '', sku: '', name: '', s: 25000, m: 29000, l: 33000 });

  async function load() {
    try {
      const [it, c, b] = await Promise.all([
        api<Item[]>('/menu-items'),
        api<Category[]>('/categories'),
        api<Branch[]>('/branches'),
      ]);
      setItems(it);
      setCats(c);
      setBranches(b);
      const bid = branchId || b[0]?.id || '';
      setBranchId(bid);
      if (!form.categoryId && c[0]) setForm((f) => ({ ...f, categoryId: c[0].id }));
      if (bid) setPrices(await api<PriceRow[]>(`/branch-item-prices?branchId=${bid}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được thực đơn');
    }
  }

  useEffect(() => { load(); }, []);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    try {
      await api('/menu-items', {
        method: 'POST',
        body: JSON.stringify({
          categoryId: form.categoryId,
          sku: form.sku,
          name: form.name,
          basePrice: Number(form.m),
          variants: [
            { name: 'S', price: Number(form.s) },
            { name: 'M', price: Number(form.m), isDefault: true },
            { name: 'L', price: Number(form.l) },
          ],
        }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tạo được món');
    }
  }

  async function override(item: Item, variant: Variant, price: number, isAvailable: boolean) {
    await api('/branch-item-prices', {
      method: 'PUT',
      body: JSON.stringify({
        branchId,
        menuItemId: item.id,
        variantId: variant.id,
        price,
        isAvailable,
      }),
    });
    await load();
  }

  async function markSoldOut(item: Item) {
    await api('/branch-item-prices', {
      method: 'PUT',
      body: JSON.stringify({ branchId, menuItemId: item.id, variantId: null, isAvailable: false }),
    });
    await load();
  }

  return (
    <AdminShell title="Thực đơn, size & giá theo chi nhánh">
      {error && <div className="badge b-danger mb-4">{error}</div>}
      <div className="flex gap-3 mb-4">
        <select className="input max-w-xs" value={branchId} onChange={async (e) => {
          setBranchId(e.target.value);
          setPrices(await api<PriceRow[]>(`/branch-item-prices?branchId=${e.target.value}`));
        }}>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      </div>
      <div className="grid lg:grid-cols-[1.5fr_.8fr] gap-5">
        <section className="card p-6 overflow-auto" style={{ background: 'var(--p-lemon)', boxShadow: 'none' }}>
          <table>
            <thead><tr><th>Món</th><th>Nhóm</th><th>S / M / L</th><th></th></tr></thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td>
                    <div className="font-extrabold">{item.name}</div>
                    <div className="text-xs" style={{ color: 'var(--text-3)' }}>{item.sku}</div>
                    {prices.some((p) => p.menuItemId === item.id && p.isAvailable === false) && (
                      <span className="badge b-danger">Tạm hết tại chi nhánh</span>
                    )}
                  </td>
                  <td>{item.category?.name}</td>
                  <td>
                    {item.variants.map((v) => {
                      const ov = prices.find((p) => p.menuItemId === item.id && p.variantId === v.id);
                      return (
                        <div key={v.id} className="flex items-center gap-2 mb-1">
                          <b>{v.name}</b>
                          <span>{vnd(ov?.price ?? v.price)}</span>
                          <button className="btn btn-ghost" onClick={() => {
                            const next = prompt(`Giá ${item.name} size ${v.name} tại chi nhánh`, String(ov?.price ?? v.price));
                            if (next) override(item, v, Number(next), ov?.isAvailable ?? true);
                          }}>Ghi đè giá</button>
                        </div>
                      );
                    })}
                  </td>
                  <td><button className="btn btn-ghost" onClick={() => markSoldOut(item)}>Tạm hết</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <form onSubmit={onCreate} className="card p-6 flex flex-col gap-3">
          <h3 className="font-extrabold text-lg">Thêm món S/M/L</h3>
          <select className="input" value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
            {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <input className="input" placeholder="SKU" value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} />
          <input className="input" placeholder="Tên món" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input className="input" type="number" placeholder="Giá S" value={form.s} onChange={(e) => setForm({ ...form, s: Number(e.target.value) })} />
          <input className="input" type="number" placeholder="Giá M" value={form.m} onChange={(e) => setForm({ ...form, m: Number(e.target.value) })} />
          <input className="input" type="number" placeholder="Giá L" value={form.l} onChange={(e) => setForm({ ...form, l: Number(e.target.value) })} />
          <button className="btn btn-primary">Lưu món</button>
        </form>
      </div>
    </AdminShell>
  );
}
