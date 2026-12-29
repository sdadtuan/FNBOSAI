'use client';

import { useEffect, useState } from 'react';
import { api, getUser } from '@/lib/api';

type Ticket = {
  id: string;
  ticketNo: number;
  lines: {
    id: string;
    status: string;
    orderLine: { itemName: string; variantName: string | null; note: string | null; slaMinutes: number | null };
  }[];
};

export default function KdsPage() {
  const user = getUser();
  const branchId = user?.branchIds?.[0];
  const [stationId, setStationId] = useState<string | null>(null);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!branchId) return;
    api<{ id: string; name: string }[]>(`/tables-kds/stations?branchId=${branchId}`)
      .then((rows) => setStationId(rows[0]?.id ?? null))
      .catch((e) => setError(e.message));
  }, [branchId]);

  useEffect(() => {
    if (!stationId) return;
    const load = () =>
      api<Ticket[]>(`/tables-kds/kds/stations/${stationId}/tickets`).then(setTickets).catch((e) => setError(e.message));
    load();
    const iv = setInterval(load, 4000);
    return () => clearInterval(iv);
  }, [stationId]);

  async function act(lineId: string, action: 'accept' | 'done' | 'served') {
    await api(`/tables-kds/kds/lines/${lineId}/${action}`, { method: 'POST' });
    if (stationId) {
      setTickets(await api<Ticket[]>(`/tables-kds/kds/stations/${stationId}/tickets`));
    }
  }

  return (
    <main className="kds-screen" style={{ padding: 24, minHeight: '100vh', background: '#0f172a', color: '#f8fafc' }}>
      <h1 style={{ fontSize: 28, marginBottom: 16 }}>KDS — Bếp / Bar</h1>
      {error && <p style={{ color: '#f87171' }}>{error}</p>}
      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fill,minmax(280px,1fr))' }}>
        {tickets.map((t) => (
          <article key={t.id} className="card" style={{ background: '#1e293b', borderRadius: 16, padding: 16 }}>
            <header style={{ fontSize: 22, fontWeight: 700, marginBottom: 12 }}>#{t.ticketNo}</header>
            {t.lines.map((l) => (
              <div key={l.id} style={{ marginBottom: 12, borderTop: '1px solid #334155', paddingTop: 8 }}>
                <p style={{ fontSize: 20 }}>
                  {l.orderLine.itemName} {l.orderLine.variantName ? `(${l.orderLine.variantName})` : ''}
                </p>
                <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                  {l.status === 'SENT' && (
                    <button type="button" className="btn btn-primary" onClick={() => act(l.id, 'accept')}>
                      Nhận
                    </button>
                  )}
                  {l.status === 'IN_PROGRESS' && (
                    <button type="button" className="btn btn-primary" onClick={() => act(l.id, 'done')}>
                      Xong
                    </button>
                  )}
                  {l.status === 'DONE' && (
                    <button type="button" className="btn" onClick={() => act(l.id, 'served')}>
                      Đã phục vụ
                    </button>
                  )}
                </div>
              </div>
            ))}
          </article>
        ))}
      </div>
    </main>
  );
}