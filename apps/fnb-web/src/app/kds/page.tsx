'use client';

import { useEffect, useState, useCallback } from 'react';
import { api, getUser } from '@/lib/api';
import { openTicketSse } from '@/lib/sse-stream';

type Ticket = {
  id: string;
  ticketNo: number;
  lines: {
    id: string;
    status: string;
    orderLine: {
      menuItemId: string;
      itemName: string;
      variantName: string | null;
      note: string | null;
      slaMinutes: number | null;
      kitchenSentAt: string | null;
    };
  }[];
};

function slaClass(sentAt: string | null, slaMinutes: number | null) {
  if (!sentAt || !slaMinutes) return '';
  const elapsed = (Date.now() - new Date(sentAt).getTime()) / 60_000;
  const ratio = elapsed / slaMinutes;
  if (ratio >= 1) return 'sla-red';
  if (ratio >= 0.8) return 'sla-yellow';
  return '';
}

export default function KdsPage() {
  const user = getUser();
  const branchId = user?.branchIds?.[0];
  const [stationId, setStationId] = useState<string | null>(null);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);

  const loadTickets = useCallback(() => {
    if (!stationId) return;
    api<Ticket[]>(`/tables-kds/kds/stations/${stationId}/tickets`).then(setTickets).catch((e) => setError(e.message));
  }, [stationId]);

  useEffect(() => {
    if (!branchId) return;
    api<{ id: string; name: string }[]>(`/tables-kds/stations?branchId=${branchId}`)
      .then((rows) => setStationId(rows[0]?.id ?? null))
      .catch((e) => setError(e.message));
  }, [branchId]);

  useEffect(() => {
    loadTickets();
  }, [loadTickets]);

  useEffect(() => {
    if (!branchId || !stationId) return;
    const stop = openTicketSse({
      ticketPath: '/tables-kds/kds/stream-ticket',
      ticketBody: { branchId, stationId },
      streamPath: (t) => `/api/tables-kds/kds/stream?ticket=${encodeURIComponent(t)}`,
      onMessage: (data) => {
        const ev = data as { type: string };
        if (ev.type === 'HEARTBEAT') setConnected(true);
        if (ev.type === 'SNAPSHOT' || ev.type === 'LINE_UPDATED' || ev.type === 'TICKET_UPDATED') loadTickets();
      },
      onReconnect: loadTickets,
    });
    return stop;
  }, [branchId, stationId, loadTickets]);

  async function act(lineId: string, action: 'accept' | 'done' | 'served') {
    await api(`/tables-kds/kds/lines/${lineId}/${action}`, { method: 'POST' });
    loadTickets();
  }

  async function soldOut(menuItemId: string, itemName: string) {
    if (!branchId || !confirm(`Báo hết món ${itemName}?`)) return;
    await api(`/tables-kds/kds/menu-items/${menuItemId}/sold-out`, {
      method: 'POST',
      body: JSON.stringify({ branchId }),
    });
  }

  return (
    <main className="kds-screen" style={{ padding: 24, minHeight: '100vh', background: '#0f172a', color: '#f8fafc' }}>
      <header className="flex justify-between items-center mb-4">
        <h1 style={{ fontSize: 32, fontWeight: 800 }}>KDS</h1>
        <span className="badge">{connected ? 'SSE ●' : 'Đang kết nối…'}</span>
      </header>
      {error && <p style={{ color: '#f87171' }}>{error}</p>}
      <div style={{ display: 'grid', gap: 20, gridTemplateColumns: 'repeat(auto-fill,minmax(300px,1fr))' }}>
        {tickets.map((t) => (
          <article key={t.id} style={{ background: '#1e293b', borderRadius: 20, padding: 20 }}>
            <header style={{ fontSize: 28, fontWeight: 800, marginBottom: 16 }}>#{t.ticketNo}</header>
            {t.lines.map((l) => {
              const cls = slaClass(l.orderLine.kitchenSentAt, l.orderLine.slaMinutes);
              return (
                <div
                  key={l.id}
                  className={cls}
                  style={{
                    marginBottom: 16,
                    borderTop: '1px solid #334155',
                    paddingTop: 12,
                    fontSize: 22,
                    background: cls === 'sla-red' ? '#7f1d1d' : cls === 'sla-yellow' ? '#713f12' : 'transparent',
                    borderRadius: 8,
                    padding: 12,
                  }}
                >
                  <p style={{ fontWeight: 700 }}>
                    {l.orderLine.itemName}{' '}
                    {l.orderLine.variantName ? `(${l.orderLine.variantName})` : ''}
                  </p>
                  <div style={{ display: 'flex', gap: 12, marginTop: 12, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{ fontSize: 16, padding: '10px 14px' }}
                      onClick={() => soldOut(l.orderLine.menuItemId, l.orderLine.itemName)}
                    >
                      Hết món
                    </button>
                    {l.status === 'SENT' && (
                      <button type="button" className="btn btn-primary" style={{ fontSize: 18, padding: '12px 20px' }} onClick={() => act(l.id, 'accept')}>
                        Nhận
                      </button>
                    )}
                    {l.status === 'IN_PROGRESS' && (
                      <button type="button" className="btn btn-primary" style={{ fontSize: 18, padding: '12px 20px' }} onClick={() => act(l.id, 'done')}>
                        Xong
                      </button>
                    )}
                    {l.status === 'DONE' && (
                      <button type="button" className="btn" style={{ fontSize: 18 }} onClick={() => act(l.id, 'served')}>
                        Đã phục vụ
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </article>
        ))}
      </div>
    </main>
  );
}