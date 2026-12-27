'use client';

import { FormEvent, useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api, vnd } from '@/lib/api';

type Supplier = { id: string; name: string; phone?: string };
type Payable = { id: string; remaining: number; amount: number; paidAmount: number; ageDays: number; supplier: { name: string } };

export default function SuppliersPage() {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [payables, setPayables] = useState<Payable[]>([]);
  const [form, setForm] = useState({ name: '', phone: '' });
  const [payAmount, setPayAmount] = useState<Record<string, number>>({});
  const [payKeys, setPayKeys] = useState<Record<string, string>>({});
  const [paying, setPaying] = useState<Record<string, boolean>>({});
  const [error, setError] = useState('');

  function keyFor(id: string) {
    if (payKeys[id]) return payKeys[id];
    const next = crypto.randomUUID();
    setPayKeys((prev) => ({ ...prev, [id]: next }));
    return next;
  }

  async function pay(id: string) {
    if (paying[id]) return;
    setPaying((prev) => ({ ...prev, [id]: true }));
    setError('');
    try {
      await api(`/finance/payables/${id}/pay`, {
        method: 'POST',
        body: JSON.stringify({ amount: payAmount[id], cashAccountType: 'BANK', idempotencyKey: keyFor(id) }),
      });
      setPayKeys((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thanh toán được');
    } finally {
      setPaying((prev) => ({ ...prev, [id]: false }));
    }
  }

  async function load() {
    try {
      const [s, p] = await Promise.all([api<Supplier[]>('/finance/suppliers'), api<Payable[]>('/finance/payables')]);
      setSuppliers(s);
      setPayables(p);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được nhà cung cấp');
    }
  }

  useEffect(() => { void load(); }, []);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api('/finance/suppliers', { method: 'POST', body: JSON.stringify(form) });
      setForm({ name: '', phone: '' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tạo được nhà cung cấp');
    }
  }

  return (
    <AdminShell title="Nhà cung cấp & Công nợ">
      {error && <div className="badge b-danger mb-3">{error}</div>}
      <div className="grid lg:grid-cols-2 gap-5">
        <section className="card p-6">
          <h3 className="font-extrabold text-lg mb-3">Nhà cung cấp</h3>
          {suppliers.map((s) => <div key={s.id} className="py-2 border-b" style={{ borderColor: 'var(--line)' }}>{s.name} {s.phone ? `· ${s.phone}` : ''}</div>)}
          <form onSubmit={onCreate} className="flex flex-col gap-2 mt-4">
            <input className="input" placeholder="Tên NCC" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <input className="input" placeholder="Điện thoại" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            <button className="btn btn-primary">Thêm NCC</button>
          </form>
        </section>
        <section className="card p-6">
          <h3 className="font-extrabold text-lg mb-3">Công nợ</h3>
          {payables.map((p) => (
            <div key={p.id} className="py-3 border-b" style={{ borderColor: 'var(--line)' }}>
              <div className="font-extrabold">{p.supplier.name}</div>
              <div>Còn lại {vnd(Number(p.remaining))} · {p.ageDays} ngày</div>
              {Number(p.remaining) > 0 && (
                <div className="flex gap-2 mt-2">
                  <input className="input" type="number" value={payAmount[p.id] ?? ''} onChange={(e) => setPayAmount({ ...payAmount, [p.id]: Number(e.target.value) })} />
                  <button className="btn" disabled={Boolean(paying[p.id])} onClick={() => void pay(p.id)}>Trả</button>
                </div>
              )}
            </div>
          ))}
        </section>
      </div>
    </AdminShell>
  );
}
