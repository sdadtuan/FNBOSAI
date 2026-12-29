'use client';

import { AdminShell } from '@/components/AdminShell';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { api, getUser } from '@/lib/api';

type FloorTable = {
  id: string;
  code: string;
  name: string;
  status: string;
  seats: number;
  shape: string;
  posX: number;
  posY: number;
  areaId: string | null;
  qrToken: string;
};

type Station = { id: string; code: string; name: string; slaMinutes: number | null };

export default function AdminTablesPage() {
  const branchId = getUser()?.branchIds?.[0];
  const [floor, setFloor] = useState<{
    areas: { id: string; name: string; code: string }[];
    tables: FloorTable[];
    stations: Station[];
  } | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [areaForm, setAreaForm] = useState({ code: '', name: '' });
  const [tableForm, setTableForm] = useState({ code: '', name: '', seats: 4 });

  const load = useCallback(() => {
    if (!branchId) return;
    api<typeof floor>(`/tables-kds/branches/${branchId}/floor`)
      .then(setFloor)
      .catch(() => setFloor(null));
  }, [branchId]);

  useEffect(() => {
    load();
  }, [load]);

  async function savePosition(tableId: string, posX: number, posY: number) {
    await api(`/tables-kds/tables/${tableId}`, {
      method: 'PATCH',
      body: JSON.stringify({ posX, posY }),
    });
    load();
  }

  function onCanvasPointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (!dragId || !floor) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const posX = Math.max(8, Math.round(e.clientX - rect.left - 44));
    const posY = Math.max(8, Math.round(e.clientY - rect.top - 36));
    setDragId(null);
    void savePosition(dragId, posX, posY);
  }

  async function onCreateArea(e: FormEvent) {
    e.preventDefault();
    if (!branchId) return;
    await api('/tables-kds/areas', {
      method: 'POST',
      body: JSON.stringify({ branchId, ...areaForm }),
    });
    setAreaForm({ code: '', name: '' });
    load();
  }

  async function onCreateTable(e: FormEvent) {
    e.preventDefault();
    if (!branchId) return;
    await api('/tables-kds/tables', {
      method: 'POST',
      body: JSON.stringify({ branchId, ...tableForm, posX: 24, posY: 24 }),
    });
    setTableForm({ code: '', name: '', seats: 4 });
    load();
  }

  async function regenQr(tableId: string) {
    const res = await api<{ qrToken: string }>(`/tables-kds/tables/${tableId}/regenerate-qr`, { method: 'POST' });
    alert(`QR token mới: ${res.qrToken.slice(0, 16)}…`);
    load();
  }

  return (
    <AdminShell title="Sơ đồ bàn">
      <p className="muted">Kéo bàn trên canvas để đặt vị trí; quản lý khu vực, trạm SLA và QR bàn.</p>
      <div className="grid lg:grid-cols-[1.2fr_.8fr] gap-5" style={{ marginTop: 16 }}>
        <section
          className="relative rounded-2xl border"
          style={{ minHeight: 480, background: 'var(--p-sky)', touchAction: 'none' }}
          onPointerUp={onCanvasPointerUp}
        >
          {floor?.tables.map((t) => (
            <button
              key={t.id}
              type="button"
              onPointerDown={() => setDragId(t.id)}
              style={{
                position: 'absolute',
                left: t.posX,
                top: t.posY,
                width: t.shape === 'ROUND' ? 80 : 96,
                height: 72,
                borderRadius: t.shape === 'ROUND' ? '50%' : 14,
                border: dragId === t.id ? '3px solid var(--accent)' : '1px solid #cbd5e1',
                background: '#fff',
                fontWeight: 700,
                cursor: 'grab',
              }}
            >
              {t.name}
              <span className="block text-xs font-normal">{t.seats} ghế</span>
            </button>
          ))}
        </section>
        <aside className="flex flex-col gap-4">
          <div className="card p-4">
            <h3 className="font-bold mb-2">Khu vực</h3>
            <ul className="text-sm mb-3">
              {floor?.areas.map((a) => (
                <li key={a.id}>
                  {a.name} <code>{a.code}</code>
                </li>
              ))}
            </ul>
            <form onSubmit={onCreateArea} className="flex flex-col gap-2">
              <input className="input" placeholder="Mã khu" value={areaForm.code} onChange={(e) => setAreaForm({ ...areaForm, code: e.target.value })} />
              <input className="input" placeholder="Tên khu" value={areaForm.name} onChange={(e) => setAreaForm({ ...areaForm, name: e.target.value })} />
              <button type="submit" className="btn btn-primary">
                Thêm khu
              </button>
            </form>
          </div>
          <div className="card p-4">
            <h3 className="font-bold mb-2">Trạm bếp / SLA</h3>
            <ul className="text-sm">
              {floor?.stations.map((s) => (
                <li key={s.id}>
                  <strong>{s.name}</strong> ({s.code}) — SLA {s.slaMinutes ?? '—'} phút
                </li>
              ))}
            </ul>
          </div>
          <form onSubmit={onCreateTable} className="card p-4 flex flex-col gap-2">
            <h3 className="font-bold">Thêm bàn</h3>
            <input className="input" placeholder="Mã bàn" value={tableForm.code} onChange={(e) => setTableForm({ ...tableForm, code: e.target.value })} />
            <input className="input" placeholder="Tên hiển thị" value={tableForm.name} onChange={(e) => setTableForm({ ...tableForm, name: e.target.value })} />
            <input className="input" type="number" min={1} value={tableForm.seats} onChange={(e) => setTableForm({ ...tableForm, seats: Number(e.target.value) })} />
            <button type="submit" className="btn btn-primary">
              Tạo bàn
            </button>
          </form>
          <div className="card p-4">
            <h3 className="font-bold mb-2">QR bàn</h3>
            <div className="flex flex-col gap-2 max-h-48 overflow-auto">
              {floor?.tables.map((t) => (
                <button key={t.id} type="button" className="btn btn-ghost text-left text-sm" onClick={() => regenQr(t.id)}>
                  Sinh lại QR — {t.name}
                </button>
              ))}
            </div>
          </div>
        </aside>
      </div>
    </AdminShell>
  );
}