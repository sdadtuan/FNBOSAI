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
  const [stations, setStations] = useState<{ id: string; name: string }[]>([]);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);

  const loadTickets = useCallback(() => {
    if (!stationId) return;
    api<Ticket[]>(`/tables-kds/kds/stations/${stationId}/tickets`)
      .then(setTickets)
      .catch((e) => setError(e.message));
  }, [stationId]);

  useEffect(() => {
    if (!branchId) return;
    api<{ id: string; name: string }[]>(`/tables-kds/stations?branchId=${branchId}`)
      .then((rows) => {
        setStations(rows);
        setStationId(rows[0]?.id ?? null);
      })
      .catch((e) => setError(e.message));
  }, [branchId]);

  useEffect(() => {
    loadTickets();
    const tick = setInterval(loadTickets, 30_000);
    return () => clearInterval(tick);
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
    try {
      await api(`/tables-kds/kds/lines/${lineId}/${action}`, { method: 'POST' });
      loadTickets();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Lỗi thao tác');
    }
  }

  async function soldOut(menuItemId: string, itemName: string) {
    if (!branchId || !confirm(`Báo hết món ${itemName}?`)) return;
    await api(`/tables-kds/kds/menu-items/${menuItemId}/sold-out`, {
      method: 'POST',
      body: JSON.stringify({ branchId }),
    });
  }

  return (
    <main className="kds-screen">
      <header className="kds-header">
        <div>
          <h1>KDS</h1>
          <p>{user?.fullName}</p>
        </div>
        <div className="kds-header-actions">
          <select className="kds-station-select" value={stationId ?? ''} onChange={(e) => setStationId(e.target.value)}>
            {stations.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <span className="kds-pill">{connected ? 'SSE ●' : 'Đang kết nối…'}</span>
        </div>
      </header>
      {error && <p className="kds-error">{error}</p>}
      <div className="kds-ticket-grid">
        {tickets.map((t) => (
          <article key={t.id} className="kds-ticket">
            <header>#{t.ticketNo}</header>
            {t.lines.map((l) => {
              const cls = slaClass(l.orderLine.kitchenSentAt, l.orderLine.slaMinutes);
              return (
                <div key={l.id} className={`kds-line ${cls}`}>
                  <p className="kds-line-title">
                    {l.orderLine.itemName}
                    {l.orderLine.variantName ? ` (${l.orderLine.variantName})` : ''}
                  </p>
                  {l.orderLine.note && <p className="kds-note">{l.orderLine.note}</p>}
                  <div className="kds-actions">
                    <button type="button" className="kds-btn ghost" onClick={() => soldOut(l.orderLine.menuItemId, l.orderLine.itemName)}>
                      Hết món
                    </button>
                    {l.status === 'SENT' && (
                      <button type="button" className="kds-btn primary" onClick={() => act(l.id, 'accept')}>
                        Nhận
                      </button>
                    )}
                    {l.status === 'IN_PROGRESS' && (
                      <button type="button" className="kds-btn primary" onClick={() => act(l.id, 'done')}>
                        Xong
                      </button>
                    )}
                    {l.status === 'DONE' && (
                      <button type="button" className="kds-btn" onClick={() => act(l.id, 'served')}>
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
      <style jsx global>{`
        .kds-screen {
          min-height: 100vh;
          min-height: 100dvh;
          padding: clamp(12px, 2vw, 28px);
          background: linear-gradient(165deg, #0f172a, #1e293b 50%, #0f172a);
          color: #f8fafc;
        }
        .kds-header {
          display: flex;
          flex-wrap: wrap;
          justify-content: space-between;
          gap: 12px;
          align-items: center;
          margin-bottom: 16px;
        }
        .kds-header h1 {
          font-size: clamp(28px, 4vw, 40px);
          font-weight: 900;
        }
        .kds-header-actions {
          display: flex;
          gap: 12px;
          align-items: center;
        }
        .kds-station-select {
          font-size: 18px;
          padding: 10px 14px;
          border-radius: 14px;
          border: 1px solid #475569;
          background: #1e293b;
          color: #fff;
        }
        .kds-pill {
          padding: 8px 14px;
          border-radius: 999px;
          background: #334155;
          font-weight: 700;
        }
        .kds-error {
          color: #fca5a5;
          margin-bottom: 12px;
        }
        .kds-ticket-grid {
          display: grid;
          gap: clamp(14px, 2vw, 22px);
          grid-template-columns: repeat(auto-fill, minmax(min(100%, 280px), 1fr));
        }
        .kds-ticket {
          background: linear-gradient(160deg, #1e293b, #334155);
          border-radius: 22px;
          padding: clamp(16px, 2.5vw, 24px);
          border: 1px solid #475569;
          box-shadow: 0 12px 40px rgba(0, 0, 0, 0.35);
        }
        .kds-ticket > header {
          font-size: clamp(24px, 3.5vw, 32px);
          font-weight: 900;
          margin-bottom: 14px;
        }
        .kds-line {
          border-top: 1px solid #475569;
          padding: 14px 0;
          border-radius: 12px;
        }
        .kds-line.sla-yellow {
          background: rgba(234, 179, 8, 0.22);
          padding: 14px 12px;
        }
        .kds-line.sla-red {
          background: rgba(220, 38, 38, 0.35);
          padding: 14px 12px;
        }
        .kds-line-title {
          font-size: clamp(20px, 2.8vw, 26px);
          font-weight: 800;
          line-height: 1.25;
        }
        .kds-note {
          font-size: 15px;
          opacity: 0.9;
          margin-top: 4px;
        }
        .kds-actions {
          display: flex;
          flex-wrap: wrap;
          gap: 10px;
          margin-top: 14px;
        }
        .kds-btn {
          font-size: clamp(16px, 2.2vw, 20px);
          font-weight: 800;
          padding: 14px 22px;
          border-radius: 14px;
          border: none;
          background: #475569;
          color: #fff;
          min-height: 48px;
        }
        .kds-btn.primary {
          background: linear-gradient(145deg, #3b82f6, #2563eb);
        }
        .kds-btn.ghost {
          background: transparent;
          border: 1px solid #64748b;
        }
        @media (orientation: portrait) {
          .kds-ticket-grid {
            grid-template-columns: 1fr;
          }
        }
      `}</style>
    </main>
  );
}