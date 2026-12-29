'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, vnd } from '@/lib/api';
import { openTicketSse } from '@/lib/sse-stream';

type FloorTable = {
  id: string;
  code: string;
  name: string;
  status: string;
  seats: number;
  posX: number;
  posY: number;
  openOrderId: string | null;
  provisionalTotal: number | null;
  awaitingPayment: boolean;
  seatedSince: string | null;
};

const STATUS_COLOR: Record<string, string> = {
  EMPTY: '#22c55e',
  SERVING: '#3b82f6',
  AWAITING_PAYMENT: '#f59e0b',
  RESERVED: '#a855f7',
  CLEANING: '#94a3b8',
};

export function DineInPos({ branchId }: { branchId: string }) {
  const [floor, setFloor] = useState<{ tables: FloorTable[]; areas: { id: string; name: string }[] } | null>(null);
  const [selectedTable, setSelectedTable] = useState<FloorTable | null>(null);
  const [orderId, setOrderId] = useState<string | null>(null);
  const [order, setOrder] = useState<{ grandTotal: number; lines: { id: string; itemName: string; kitchenLineStatus?: string }[] } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const loadFloor = useCallback(() => {
    api<{ tables: FloorTable[]; areas: { id: string; name: string }[] }>(`/tables-kds/branches/${branchId}/floor`).then(setFloor);
  }, [branchId]);

  useEffect(() => {
    loadFloor();
  }, [loadFloor]);

  useEffect(() => {
    const stop = openTicketSse({
      ticketPath: '/tables-kds/kds/pos-stream-ticket',
      ticketBody: { branchId },
      streamPath: (t) => `/api/tables-kds/kds/pos-stream?ticket=${encodeURIComponent(t)}`,
      onMessage: (data) => {
        const ev = data as { type: string; itemName?: string; cleared?: boolean };
        if (ev.type === 'LINE_READY' && ev.itemName) setToast(`Món xong: ${ev.itemName}`);
        if (ev.type === 'ITEM_SOLD_OUT' && ev.itemName) {
          setToast(ev.cleared ? `Mở bán lại: ${ev.itemName}` : `Hết món: ${ev.itemName}`);
        }
      },
      onReconnect: loadFloor,
    });
    return stop;
  }, [branchId, loadFloor]);

  const seatedMin = useMemo(() => {
    if (!selectedTable?.seatedSince) return null;
    return Math.floor((Date.now() - new Date(selectedTable.seatedSince).getTime()) / 60_000);
  }, [selectedTable]);

  async function openTable(t: FloorTable) {
    const res = await api<{ id: string }>(`/tables-kds/tables/${t.id}/open`, {
      method: 'POST',
      body: JSON.stringify({ clientOrderId: crypto.randomUUID(), idempotencyKey: crypto.randomUUID() }),
    });
    setOrderId(res.id);
    setSelectedTable(t);
    loadFloor();
  }

  async function loadOrder(id: string) {
    const o = await api<typeof order>(`/pos/orders/${id}`);
    setOrder(o);
  }

  useEffect(() => {
    if (orderId) loadOrder(orderId);
  }, [orderId]);

  return (
    <div className="grid" style={{ gridTemplateColumns: '1fr 360px', gap: 16, minHeight: '70vh' }}>
      <section>
        <h2 className="text-lg font-bold mb-2">Sơ đồ bàn</h2>
        <div className="relative rounded-2xl border border-slate-700" style={{ minHeight: 420, background: '#0f172a' }}>
          {floor?.tables.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setSelectedTable(t);
                if (t.openOrderId) setOrderId(t.openOrderId);
                else setOrderId(null);
              }}
              style={{
                position: 'absolute',
                left: t.posX || 20,
                top: t.posY || 20,
                width: 88,
                height: 72,
                borderRadius: 12,
                border: selectedTable?.id === t.id ? '3px solid #fff' : '1px solid #334155',
                background: STATUS_COLOR[t.status] ?? '#64748b',
                color: '#fff',
                fontWeight: 700,
                fontSize: 13,
              }}
            >
              {t.name}
              {t.provisionalTotal != null && (
                <span style={{ display: 'block', fontSize: 11 }}>{vnd(t.provisionalTotal)}</span>
              )}
            </button>
          ))}
        </div>
      </section>
      <aside className="card bento p-4">
        {toast && (
          <p className="badge mb-2" onClick={() => setToast(null)}>
            {toast}
          </p>
        )}
        {selectedTable ? (
          <>
            <h3 className="font-bold">{selectedTable.name}</h3>
            <p className="muted text-sm">{selectedTable.status}</p>
            {seatedMin != null && <p className="text-sm">Ngồi {seatedMin} phút</p>}
            {!orderId ? (
              <button type="button" className="btn btn-primary mt-3 w-full" onClick={() => openTable(selectedTable)}>
                Mở bàn
              </button>
            ) : (
              <>
                <p className="mt-2 font-semibold">Bill: {orderId.slice(0, 8)}…</p>
                {order && <p className="text-xl font-bold">{vnd(order.grandTotal)}</p>}
                <div className="flex flex-col gap-2 mt-3">
                  <a className="btn" href={`/pos?order=${orderId}&mode=dine`}>
                    Thêm món / thanh toán
                  </a>
                  <button
                    type="button"
                    className="btn"
                    onClick={async () => {
                      await api(`/tables-kds/orders/${orderId}/send-kitchen`, {
                        method: 'POST',
                        body: JSON.stringify({ idempotencyKey: crypto.randomUUID() }),
                      });
                      loadOrder(orderId);
                    }}
                  >
                    Gửi bếp
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={async () => {
                      await api(`/tables-kds/orders/${orderId}/interim-bill`, { method: 'POST' });
                      loadFloor();
                    }}
                  >
                    Tạm tính
                  </button>
                </div>
              </>
            )}
          </>
        ) : (
          <p className="muted">Chọn bàn trên sơ đồ</p>
        )}
      </aside>
    </div>
  );
}