'use client';

import { AdminShell } from '@/components/AdminShell';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { api, getUser } from '@/lib/api';
import type { SaasMe } from '@/lib/entitlements';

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
};

type Station = { id: string; code: string; name: string; isActive: boolean };

type MenuRow = { id: string; name: string; sku: string; stationId?: string | null; slaMinutes?: number | null };

const SHAPES = [
  { id: 'ROUND', label: 'Tròn' },
  { id: 'SQUARE', label: 'Vuông' },
  { id: 'RECT', label: 'Chữ nhật' },
];

const STATUS_GRAD: Record<string, string> = {
  EMPTY: 'linear-gradient(145deg,#bbf7d0,#22c55e)',
  SERVING: 'linear-gradient(145deg,#bfdbfe,#3b82f6)',
  AWAITING_PAYMENT: 'linear-gradient(145deg,#fde68a,#f59e0b)',
  RESERVED: 'linear-gradient(145deg,#e9d5ff,#a855f7)',
  CLEANING: 'linear-gradient(145deg,#e2e8f0,#94a3b8)',
};

export default function AdminTablesPage() {
  const branchId = getUser()?.branchIds?.[0];
  const [readOnly, setReadOnly] = useState(false);
  const [floor, setFloor] = useState<{
    areas: { id: string; name: string; code: string }[];
    tables: FloorTable[];
    stations: Station[];
  } | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [areaForm, setAreaForm] = useState({ code: '', name: '' });
  const [tableForm, setTableForm] = useState({ code: '', name: '', seats: 4 });
  const [stationForm, setStationForm] = useState({ code: '', name: '' });
  const [menuRows, setMenuRows] = useState<MenuRow[]>([]);
  const [msg, setMsg] = useState('');

  const selected = floor?.tables.find((t) => t.id === selectedTableId) ?? null;

  const load = useCallback(() => {
    if (!branchId) return;
    api<typeof floor>(`/tables-kds/branches/${branchId}/floor`)
      .then(setFloor)
      .catch(() => setFloor(null));
    api<MenuRow[]>('/menu-items').then(setMenuRows).catch(() => setMenuRows([]));
  }, [branchId]);

  useEffect(() => {
    load();
    api<SaasMe>('/saas/me').then((m) => setReadOnly(Boolean(m.readOnly))).catch(() => setReadOnly(false));
  }, [load]);

  async function patchTable(tableId: string, data: Record<string, unknown>) {
    if (readOnly) return;
    await api(`/tables-kds/tables/${tableId}`, { method: 'PATCH', body: JSON.stringify(data) });
    load();
  }

  function onCanvasPointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (!dragId || readOnly) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const posX = Math.max(8, Math.round(e.clientX - rect.left - 48));
    const posY = Math.max(8, Math.round(e.clientY - rect.top - 40));
    setDragId(null);
    void patchTable(dragId, { posX, posY });
  }

  async function onCreateArea(e: FormEvent) {
    e.preventDefault();
    if (!branchId || readOnly) return;
    await api('/tables-kds/areas', { method: 'POST', body: JSON.stringify({ branchId, ...areaForm }) });
    setAreaForm({ code: '', name: '' });
    load();
  }

  async function onCreateTable(e: FormEvent) {
    e.preventDefault();
    if (!branchId || readOnly) return;
    await api('/tables-kds/tables', {
      method: 'POST',
      body: JSON.stringify({ branchId, ...tableForm, posX: 24, posY: 24, shape: 'ROUND' }),
    });
    setTableForm({ code: '', name: '', seats: 4 });
    load();
  }

  async function onCreateStation(e: FormEvent) {
    e.preventDefault();
    if (!branchId || readOnly) return;
    await api('/tables-kds/stations', { method: 'POST', body: JSON.stringify({ branchId, ...stationForm }) });
    setStationForm({ code: '', name: '' });
    setMsg('Đã thêm trạm');
    load();
  }

  async function regenQr(tableId: string) {
    if (readOnly) return;
    const res = await api<{ qrToken: string }>(`/tables-kds/tables/${tableId}/regenerate-qr`, { method: 'POST' });
    setMsg(`QR mới: ${res.qrToken.slice(0, 12)}…`);
    load();
  }

  async function saveMenuKitchen(itemId: string, stationId: string, slaMinutes: number) {
    if (readOnly) return;
    await api(`/menu-items/${itemId}`, {
      method: 'PATCH',
      body: JSON.stringify({ stationId: stationId || null, slaMinutes: slaMinutes || null }),
    });
    setMsg('Đã cập nhật món');
    load();
  }

  return (
    <AdminShell title="Sơ đồ bàn & bếp">
      {readOnly && <p className="badge b-danger mb-3">Thuê bao chỉ xem — không chỉnh sơ đồ.</p>}
      {msg && <p className="badge b-ok mb-3">{msg}</p>}
      <div className="grid lg:grid-cols-[1.35fr_.85fr] gap-5">
        <section
          className="admin-floor-canvas"
          onPointerUp={onCanvasPointerUp}
        >
          {floor?.tables.map((t) => (
            <button
              key={t.id}
              type="button"
              className="admin-table-tile"
              onPointerDown={() => !readOnly && setDragId(t.id)}
              onClick={() => setSelectedTableId(t.id)}
              style={{
                left: t.posX,
                top: t.posY,
                width: t.shape === 'RECT' ? 112 : t.shape === 'ROUND' ? 84 : 96,
                height: t.shape === 'RECT' ? 72 : 84,
                borderRadius: t.shape === 'ROUND' ? '50%' : 18,
                background: STATUS_GRAD[t.status] ?? STATUS_GRAD.SERVING,
                outline: selectedTableId === t.id ? '3px solid var(--accent)' : undefined,
              }}
            >
              <strong>{t.name}</strong>
              <span>{t.seats} ghế</span>
              <small>{t.status}</small>
            </button>
          ))}
        </section>
        <aside className="flex flex-col gap-4">
          {selected && (
            <div className="card p-4 bento">
              <h3 className="font-extrabold">{selected.name}</h3>
              <label className="text-sm font-bold mt-2 block">Hình dạng</label>
              <div className="flex gap-2 flex-wrap">
                {SHAPES.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`btn ${selected.shape === s.id ? 'btn-primary' : 'btn-ghost'}`}
                    disabled={readOnly}
                    onClick={() => patchTable(selected.id, { shape: s.id })}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              <label className="text-sm font-bold mt-3 block">Số ghế</label>
              <input
                className="input"
                type="number"
                min={1}
                disabled={readOnly}
                defaultValue={selected.seats}
                onBlur={(e) => patchTable(selected.id, { seats: Number(e.target.value) })}
              />
              <button type="button" className="btn w-full mt-3" disabled={readOnly} onClick={() => regenQr(selected.id)}>
                Sinh lại QR
              </button>
            </div>
          )}
          <div className="card p-4">
            <h3 className="font-bold">Trạm chế biến</h3>
            <ul className="text-sm my-2">
              {floor?.stations.map((s) => (
                <li key={s.id}>
                  <strong>{s.name}</strong> ({s.code})
                </li>
              ))}
            </ul>
            <form onSubmit={onCreateStation} className="flex flex-col gap-2">
              <input className="input" placeholder="Mã trạm" value={stationForm.code} onChange={(e) => setStationForm({ ...stationForm, code: e.target.value })} disabled={readOnly} />
              <input className="input" placeholder="Tên trạm" value={stationForm.name} onChange={(e) => setStationForm({ ...stationForm, name: e.target.value })} disabled={readOnly} />
              <button type="submit" className="btn btn-primary" disabled={readOnly}>
                Thêm trạm
              </button>
            </form>
          </div>
          <div className="card p-4 max-h-64 overflow-auto">
            <h3 className="font-bold">SLA & trạm món</h3>
            {menuRows.slice(0, 40).map((m) => (
              <MenuKitchenRow key={m.id} row={m} stations={floor?.stations ?? []} readOnly={readOnly} onSave={saveMenuKitchen} />
            ))}
          </div>
          <form onSubmit={onCreateArea} className="card p-4 flex flex-col gap-2">
            <h3 className="font-bold">Khu vực</h3>
            <input className="input" placeholder="Mã" value={areaForm.code} onChange={(e) => setAreaForm({ ...areaForm, code: e.target.value })} disabled={readOnly} />
            <input className="input" placeholder="Tên" value={areaForm.name} onChange={(e) => setAreaForm({ ...areaForm, name: e.target.value })} disabled={readOnly} />
            <button type="submit" className="btn btn-primary" disabled={readOnly}>
              Thêm khu
            </button>
          </form>
          <form onSubmit={onCreateTable} className="card p-4 flex flex-col gap-2">
            <h3 className="font-bold">Thêm bàn</h3>
            <input className="input" value={tableForm.code} onChange={(e) => setTableForm({ ...tableForm, code: e.target.value })} placeholder="Mã" disabled={readOnly} />
            <input className="input" value={tableForm.name} onChange={(e) => setTableForm({ ...tableForm, name: e.target.value })} placeholder="Tên" disabled={readOnly} />
            <button type="submit" className="btn btn-primary" disabled={readOnly}>
              Tạo bàn
            </button>
          </form>
        </aside>
      </div>
      <style jsx>{`
        .admin-floor-canvas {
          position: relative;
          min-height: 520px;
          border-radius: 28px;
          background: linear-gradient(165deg, var(--p-sky), #fff 45%, var(--p-mint));
          border: 1px solid var(--border);
          touch-action: none;
        }
        .admin-table-tile {
          position: absolute;
          display: flex;
          flex-direction: column;
          align-items: flex-start;
          justify-content: center;
          padding: 10px;
          font-weight: 800;
          border: 2px solid rgba(255, 255, 255, 0.65);
          box-shadow: 0 8px 24px rgba(15, 23, 42, 0.12);
          color: #0f172a;
          cursor: grab;
        }
        .admin-table-tile small {
          font-size: 10px;
          font-weight: 600;
          opacity: 0.85;
        }
      `}</style>
    </AdminShell>
  );
}

function MenuKitchenRow({
  row,
  stations,
  readOnly,
  onSave,
}: {
  row: MenuRow;
  stations: Station[];
  readOnly: boolean;
  onSave: (id: string, stationId: string, sla: number) => void;
}) {
  const [stationId, setStationId] = useState(row.stationId ?? '');
  const [sla, setSla] = useState(row.slaMinutes ?? 15);
  return (
    <div className="py-2 border-b text-xs flex flex-col gap-1">
      <span className="font-bold">{row.name}</span>
      <CardActions row={row} stations={stations} readOnly={readOnly} stationId={stationId} sla={sla} setStationId={setStationId} setSla={setSla} onSave={onSave} />
    </div>
  );
}

function CardActions({
  row,
  stations,
  readOnly,
  stationId,
  sla,
  setStationId,
  setSla,
  onSave,
}: {
  row: MenuRow;
  stations: Station[];
  readOnly: boolean;
  stationId: string;
  sla: number;
  setStationId: (v: string) => void;
  setSla: (v: number) => void;
  onSave: (id: string, stationId: string, sla: number) => void;
}) {
  return (
    <div className="flex gap-2 flex-wrap items-center">
      <select className="input text-xs flex-1" value={stationId} disabled={readOnly} onChange={(e) => setStationId(e.target.value)}>
        <option value="">— trạm —</option>
        {stations.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      <input className="input text-xs w-16" type="number" min={1} value={sla} disabled={readOnly} onChange={(e) => setSla(Number(e.target.value))} />
      <button type="button" className="btn btn-ghost text-xs" disabled={readOnly} onClick={() => onSave(row.id, stationId, sla)}>
        Lưu
      </button>
    </div>
  );
}