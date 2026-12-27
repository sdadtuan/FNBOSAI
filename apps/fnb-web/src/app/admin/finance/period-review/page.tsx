'use client';

import { useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api, vnd } from '@/lib/api';

type Bill = { id: string; orderNo: string; grandTotal: number; branchId: string; createdAt: string };

export default function PeriodReviewPage() {
  const [rows, setRows] = useState<Bill[]>([]);
  const [error, setError] = useState('');
  const [reason, setReason] = useState('Ghi bill offline vào kỳ hiện tại');

  async function load() {
    try {
      setRows(await api<Bill[]>('/pos/orders/period-review'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được bill chờ kỳ');
    }
  }

  useEffect(() => { void load(); }, []);

  return (
    <AdminShell title="Bill chờ kỳ">
      {error && <div className="badge b-danger mb-3">{error}</div>}
      <section className="card p-6">
        <label className="block mb-4">Lý do xử lý<input className="input mt-1" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        {rows.map((row) => (
          <div key={row.id} className="flex justify-between py-2 border-b" style={{ borderColor: 'var(--line)' }}>
            <span>{row.orderNo} · {vnd(Number(row.grandTotal))}</span>
            <button className="btn btn-primary" onClick={() => api(`/pos/orders/${row.id}/period-review`, { method: 'POST', body: JSON.stringify({ reason }) }).then(() => load()).catch((err) => setError(err instanceof Error ? err.message : 'Không xử lý được'))}>Ghi vào kỳ hiện tại</button>
          </div>
        ))}
        {!rows.length && <p>Không có bill chờ xử lý.</p>}
      </section>
    </AdminShell>
  );
}
