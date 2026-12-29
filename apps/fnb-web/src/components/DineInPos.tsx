'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, vnd } from '@/lib/api';
import { openTicketSse } from '@/lib/sse-stream';
import {
  friendlyApiError,
  splitAmountsEqual,
  VOID_REASONS,
  wasteRatioForStatus,
  type KitchenLineStatus,
} from '@/lib/dine-in-utils';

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

type Variant = { id: string; name: string; price: number; isDefault: boolean; isAvailable: boolean };
type Option = { id: string; name: string; isDefault: boolean };
type Group = {
  id: string;
  name: string;
  selectionType: 'SINGLE' | 'MULTI';
  minSelect: number;
  isRequired: boolean;
  options: Option[];
};
type MenuItem = {
  id: string;
  name: string;
  isAvailable: boolean;
  variants: Variant[];
  optionGroups: Group[];
};
type Menu = { categories: { id: string; name: string; items: MenuItem[] }[] };

type OrderLine = {
  id: string;
  menuItemId: string;
  itemName: string;
  variantName: string | null;
  qty: number;
  lineTotal: number;
  kitchenLineStatus?: KitchenLineStatus;
  note?: string | null;
};

type Order = {
  id: string;
  orderNo: string;
  status: string;
  grandTotal: number;
  isSplitHost?: boolean;
  parentOrderId?: string | null;
  splitShareAmount?: number | null;
  awaitingPayment?: boolean;
  lines: OrderLine[];
};

type SplitPart = { order: Order; targetAmount: number };

type ReadyItem = { orderLineId: string; itemName: string };

const STATUS_STYLES: Record<string, { bg: string; border: string }> = {
  EMPTY: { bg: 'linear-gradient(145deg,#22c55e,#16a34a)', border: '#86efac' },
  SERVING: { bg: 'linear-gradient(145deg,#3b82f6,#2563eb)', border: '#93c5fd' },
  AWAITING_PAYMENT: { bg: 'linear-gradient(145deg,#f59e0b,#d97706)', border: '#fcd34d' },
  RESERVED: { bg: 'linear-gradient(145deg,#a855f7,#7c3aed)', border: '#d8b4fe' },
  CLEANING: { bg: 'linear-gradient(145deg,#94a3b8,#64748b)', border: '#cbd5e1' },
};

function defaultOptionIds(item: MenuItem): string[] {
  const ids: string[] = [];
  for (const g of item.optionGroups) {
    const defaults = g.options.filter((o) => o.isDefault);
    if (defaults.length) {
      ids.push(...defaults.map((d) => d.id));
      continue;
    }
    if (g.isRequired && g.options[0]) ids.push(g.options[0].id);
  }
  return ids;
}

export function DineInPos({ branchId, readOnly = false }: { branchId: string; readOnly?: boolean }) {
  const [floor, setFloor] = useState<{ tables: FloorTable[]; areas: { id: string; name: string }[] } | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [menuCat, setMenuCat] = useState('');
  const [selectedTable, setSelectedTable] = useState<FloorTable | null>(null);
  const [orderId, setOrderId] = useState<string | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [splitParts, setSplitParts] = useState<SplitPart[]>([]);
  const [soldOutIds, setSoldOutIds] = useState<Set<string>>(new Set());
  const [readyQueue, setReadyQueue] = useState<ReadyItem[]>([]);
  const [banner, setBanner] = useState<{ tone: 'ok' | 'err' | 'info'; text: string } | null>(null);
  const [floorMode, setFloorMode] = useState<'normal' | 'transfer' | 'merge'>('normal');
  const [picker, setPicker] = useState<MenuItem | null>(null);
  const [pickedVariant, setPickedVariant] = useState('');
  const [selectedLineIds, setSelectedLineIds] = useState<Set<string>>(new Set());
  const [voidLine, setVoidLine] = useState<OrderLine | null>(null);
  const [voidReason, setVoidReason] = useState(VOID_REASONS[0]);
  const [voidPin, setVoidPin] = useState('');
  const [remakeLine, setRemakeLine] = useState<OrderLine | null>(null);
  const [remakeReason, setRemakeReason] = useState('');
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitMode, setSplitMode] = useState<'BY_ITEM' | 'BY_HEAD' | 'BY_AMOUNT'>('BY_HEAD');
  const [splitCount, setSplitCount] = useState(2);
  const [splitBuckets, setSplitBuckets] = useState<string[][]>([[], []]);
  const [payTarget, setPayTarget] = useState<Order | null>(null);
  const [cashAmount, setCashAmount] = useState(0);
  const [qrAmount, setQrAmount] = useState(0);
  const [tipOpen, setTipOpen] = useState(false);
  const [tipAmount, setTipAmount] = useState(0);
  const [tipPool, setTipPool] = useState<'PERSONAL' | 'SHARED'>('SHARED');
  const [employees, setEmployees] = useState<{ id: string; fullName: string }[]>([]);
  const [tipEmployeeId, setTipEmployeeId] = useState('');

  const notify = (text: string, tone: 'ok' | 'err' | 'info' = 'info') => setBanner({ text, tone });
  const run = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      notify(friendlyApiError(e), 'err');
    }
  };

  const loadFloor = useCallback(() => {
    api<{ tables: FloorTable[]; areas: { id: string; name: string }[] }>(`/tables-kds/branches/${branchId}/floor`)
      .then(setFloor)
      .catch((e) => notify(friendlyApiError(e), 'err'));
  }, [branchId]);

  const loadOrder = useCallback(async (id: string) => {
    const o = await api<Order>(`/pos/orders/${id}`);
    setOrder(o);
    if (o.isSplitHost) {
      const open = await api<Order[]>(`/pos/orders?branchId=${branchId}&status=OPEN`);
      const children = open.filter((x) => x.parentOrderId === id);
      setSplitParts(
        children.map((c) => ({
          order: c,
          targetAmount: Number(c.splitShareAmount ?? c.grandTotal),
        })),
      );
    } else if (!o.parentOrderId) setSplitParts([]);
    return o;
  }, [branchId]);

  useEffect(() => {
    loadFloor();
    api<Menu>(`/pos/branches/${branchId}/menu`).then((m) => {
      setMenu(m);
      setMenuCat(m.categories[0]?.id ?? '');
      const unavailable = new Set<string>();
      for (const c of m.categories) {
        for (const it of c.items) if (!it.isAvailable) unavailable.add(it.id);
      }
      setSoldOutIds(unavailable);
    });
    api<{ id: string; fullName: string }[]>('/employees').then(setEmployees).catch(() => setEmployees([]));
  }, [branchId, loadFloor]);

  useEffect(() => {
    const stop = openTicketSse({
      ticketPath: '/tables-kds/kds/pos-stream-ticket',
      ticketBody: { branchId },
      streamPath: (t) => `/api/tables-kds/kds/pos-stream?ticket=${encodeURIComponent(t)}`,
      onMessage: (data) => {
        const ev = data as {
          type: string;
          itemName?: string;
          lineId?: string;
          menuItemId?: string;
          cleared?: boolean;
        };
        if (ev.type === 'LINE_READY' && ev.itemName && ev.lineId) {
          setReadyQueue((q) => [...q.filter((x) => x.orderLineId !== ev.lineId), { orderLineId: ev.lineId!, itemName: ev.itemName! }]);
          notify(`Món xong: ${ev.itemName}`, 'ok');
        }
        if (ev.type === 'ITEM_SOLD_OUT' && ev.menuItemId) {
          setSoldOutIds((s) => {
            const n = new Set(s);
            if (ev.cleared) n.delete(ev.menuItemId!);
            else n.add(ev.menuItemId!);
            return n;
          });
          notify(ev.cleared ? `Mở bán lại: ${ev.itemName}` : `Hết món: ${ev.itemName}`, 'info');
          api<Menu>(`/pos/branches/${branchId}/menu`).then(setMenu);
        }
      },
      onReconnect: () => {
        loadFloor();
        if (orderId) void loadOrder(orderId);
      },
    });
    return stop;
  }, [branchId, loadFloor, orderId, loadOrder]);

  useEffect(() => {
    if (orderId) void loadOrder(orderId);
  }, [orderId, loadOrder]);

  const unsentCount = useMemo(
    () => order?.lines.filter((l) => l.kitchenLineStatus === 'NEW' || l.kitchenLineStatus === 'HELD').length ?? 0,
    [order],
  );

  const seatedMin = useMemo(() => {
    if (!selectedTable?.seatedSince) return null;
    return Math.floor((Date.now() - new Date(selectedTable.seatedSince).getTime()) / 60_000);
  }, [selectedTable]);

  const menuItems = menu?.categories.find((c) => c.id === menuCat)?.items ?? [];
  const payAmount = payTarget ? Number(payTarget.splitShareAmount ?? payTarget.grandTotal) : 0;

  async function openTable(t: FloorTable) {
    if (readOnly) return;
    const res = await api<Order>(`/tables-kds/tables/${t.id}/open`, {
      method: 'POST',
      body: JSON.stringify({ clientOrderId: crypto.randomUUID(), idempotencyKey: crypto.randomUUID() }),
    });
    setOrderId(res.id);
    setSelectedTable(t);
    setOrder(res);
    loadFloor();
    notify(`Đã mở ${t.name}`, 'ok');
  }

  async function onTableClick(t: FloorTable) {
    if (floorMode === 'transfer' && orderId && t.id !== selectedTable?.id) {
      await run(async () => {
        await api(`/tables-kds/orders/${orderId}/transfer`, {
          method: 'POST',
          body: JSON.stringify({ targetTableId: t.id }),
        });
        setSelectedTable(t);
        setFloorMode('normal');
        loadFloor();
        await loadOrder(orderId);
        notify(`Đã chuyển sang ${t.name}`, 'ok');
      });
      return;
    }
    if (floorMode === 'merge' && orderId && t.openOrderId && t.openOrderId !== orderId) {
      await run(async () => {
        await api(`/tables-kds/orders/${orderId}/merge`, {
          method: 'POST',
          body: JSON.stringify({ sourceOrderId: t.openOrderId }),
        });
        setFloorMode('normal');
        loadFloor();
        await loadOrder(orderId);
        notify(`Đã gộp bill từ ${t.name}`, 'ok');
      });
      return;
    }
    setSelectedTable(t);
    if (t.openOrderId) setOrderId(t.openOrderId);
    else setOrderId(null);
  }

  async function addLine(item: MenuItem, variantId: string) {
    if (!orderId || readOnly) return;
  const optIds = defaultOptionIds(item);
    await api(`/pos/orders/${orderId}/lines`, {
      method: 'POST',
      body: JSON.stringify({ menuItemId: item.id, variantId, optionIds: optIds, qty: 1 }),
    });
    setPicker(null);
    await loadOrder(orderId);
    notify(`Đã thêm ${item.name}`, 'ok');
  }

  async function toggleHold(line: OrderLine) {
    if (!orderId || readOnly) return;
    const hold = line.kitchenLineStatus !== 'HELD';
    await api(`/tables-kds/orders/${orderId}/lines/${line.id}/hold`, {
      method: 'PATCH',
      body: JSON.stringify({ hold }),
    });
    await loadOrder(orderId);
  }

  async function sendKitchen(lineIds?: string[]) {
    if (!orderId || readOnly) return;
    await api(`/tables-kds/orders/${orderId}/send-kitchen`, {
      method: 'POST',
      body: JSON.stringify({ idempotencyKey: crypto.randomUUID(), lineIds }),
    });
    await loadOrder(orderId);
    notify('Đã gửi bếp', 'ok');
  }

  async function confirmVoid() {
    if (!orderId || !voidLine || readOnly) return;
    await api(`/tables-kds/orders/${orderId}/lines/${voidLine.id}/void-sent`, {
      method: 'POST',
      body: JSON.stringify({ reason: voidReason, managerPin: voidPin }),
    });
    setVoidLine(null);
    setVoidPin('');
    await loadOrder(orderId);
    notify('Đã huỷ món', 'ok');
  }

  async function confirmRemake() {
    if (!orderId || !remakeLine || !remakeReason.trim() || readOnly) return;
    await api(`/tables-kds/orders/${orderId}/lines/${remakeLine.id}/remake`, {
      method: 'POST',
      body: JSON.stringify({ reason: remakeReason }),
    });
    setRemakeLine(null);
    setRemakeReason('');
    await loadOrder(orderId);
    notify('Đã tạo remake và gửi bếp', 'ok');
  }

  async function interim() {
    if (!orderId || readOnly) return;
    await api(`/tables-kds/orders/${orderId}/interim-bill`, { method: 'POST' });
    loadFloor();
    await loadOrder(orderId);
    notify('Đã in tạm tính · bàn chờ thanh toán', 'ok');
  }

  async function splitOrderLines() {
    if (!orderId || !selectedLineIds.size || readOnly) return;
    const res = await api<{ child: Order }>(`/tables-kds/orders/${orderId}/split`, {
      method: 'POST',
      body: JSON.stringify({
        lineIds: [...selectedLineIds],
        clientOrderId: crypto.randomUUID(),
        idempotencyKey: crypto.randomUUID(),
      }),
    });
    setSelectedLineIds(new Set());
    await loadOrder(orderId);
    setOrderId(res.child.id);
    notify('Đã tách bill con', 'ok');
  }

  async function confirmSplitBill() {
    if (!orderId || !order || readOnly) return;
    const body: {
      mode: typeof splitMode;
      parts: number;
      lineIdsPerPart?: string[][];
      amounts?: number[];
    } = {
      mode: splitMode,
      parts: splitCount,
    };
    if (splitMode === 'BY_ITEM') {
      body.parts = 2;
      body.lineIdsPerPart = [splitBuckets[0], splitBuckets[1] ?? []];
    }
    if (splitMode === 'BY_AMOUNT') {
      body.amounts = splitPreview;
    }
    const res = await api<{ parts: SplitPart[] }>(`/tables-kds/orders/${orderId}/split-bill`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
    setSplitParts(res.parts);
    setSplitOpen(false);
    await loadOrder(orderId);
    notify('Đã chia bill — thanh toán từng phần con', 'ok');
  }

  async function markServed(orderLineId: string) {
    if (readOnly) return;
    await api(`/tables-kds/kds/order-lines/${orderLineId}/served`, { method: 'POST' });
    setReadyQueue((q) => q.filter((x) => x.orderLineId !== orderLineId));
    if (orderId) await loadOrder(orderId);
  }

  async function submitTip() {
    if (!orderId || tipAmount <= 0 || readOnly) return;
    await api(`/tables-kds/orders/${orderId}/tips`, {
      method: 'POST',
      body: JSON.stringify({
        amount: tipAmount,
        pool: tipPool,
        employeeId: tipPool === 'PERSONAL' ? tipEmployeeId || undefined : undefined,
      }),
    });
    setTipOpen(false);
    notify('Đã ghi tip', 'ok');
  }

  async function submitPay() {
    if (!payTarget || readOnly) return;
    const id = payTarget.id;
    const fresh = await api<Order>(`/pos/orders/${id}`);
    const grand = Number(fresh.splitShareAmount ?? fresh.grandTotal);
    const payments: { method: string; amount: number; tendered?: number; referenceNo?: string }[] = [];
    const qr = Math.min(qrAmount, grand);
    const cash = grand - qr;
    if (qr > 0) payments.push({ method: 'BANK_QR', amount: qr, referenceNo: 'MANUAL' });
    if (cash > 0) payments.push({ method: 'CASH', amount: cash, tendered: cashAmount || cash });
    await api(`/pos/orders/${id}/pay`, {
      method: 'POST',
      body: JSON.stringify({ idempotencyKey: crypto.randomUUID(), payments, clientGrandTotal: grand }),
    });
    setPayTarget(null);
    setCashAmount(0);
    setQrAmount(0);
    if (order?.isSplitHost && orderId) {
      await loadOrder(orderId);
    } else {
      setOrderId(null);
      setOrder(null);
      loadFloor();
    }
    notify('Thanh toán thành công', 'ok');
  }

  const splitPreview =
    order && splitMode !== 'BY_ITEM' ? splitAmountsEqual(Number(order.grandTotal), splitCount) : [];

  const disabled = readOnly;

  return (
    <div className="dine-in-root">
      {readOnly && (
        <p className="badge b-danger mb-3">Thuê bao chỉ xem — không thể gọi món hay thanh toán.</p>
      )}
      {banner && (
        <p
          className={`badge mb-3 ${banner.tone === 'err' ? 'b-danger' : banner.tone === 'ok' ? 'b-ok' : 'b-warn'}`}
          onClick={() => setBanner(null)}
        >
          {banner.text}
        </p>
      )}

      {readyQueue.length > 0 && (
        <div className="card bento p-3 mb-3">
          <strong>Món xong · xác nhận phục vụ</strong>
          <ul className="mt-2 flex flex-col gap-2">
            {readyQueue.map((r) => (
              <li key={r.orderLineId} className="flex justify-between items-center gap-2">
                <span>{r.itemName}</span>
                <button type="button" className="btn btn-primary" disabled={disabled} onClick={() => run(() => markServed(r.orderLineId))}>
                  Đã phục vụ
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="dine-grid">
        <section>
          <header className="flex flex-wrap gap-2 items-center justify-between mb-2">
            <h2 className="text-lg font-extrabold">Sơ đồ bàn</h2>
            {floorMode !== 'normal' && (
              <span className="badge b-warn">
                {floorMode === 'transfer' ? 'Chọn bàn đích để chuyển' : 'Chọn bàn nguồn để gộp bill'}
              </span>
            )}
          </header>
          <div className="dine-floor-canvas">
            {floor?.tables.map((t) => {
              const st = STATUS_STYLES[t.status] ?? STATUS_STYLES.SERVING;
              return (
                <button
                  key={t.id}
                  type="button"
                  className="dine-table-tile"
                  onClick={() => onTableClick(t)}
                  style={{
                    left: t.posX || 16,
                    top: t.posY || 16,
                    background: st.bg,
                    borderColor: selectedTable?.id === t.id ? '#fff' : st.border,
                    boxShadow: selectedTable?.id === t.id ? '0 0 0 3px rgba(255,255,255,.45)' : undefined,
                  }}
                >
                  <span className="dine-table-name">{t.name}</span>
                  {t.provisionalTotal != null && <span className="dine-table-amt">{vnd(t.provisionalTotal)}</span>}
                  {t.seatedSince && selectedTable?.id === t.id && seatedMin != null && (
                    <span className="dine-table-meta">{seatedMin}′</span>
                  )}
                </button>
              );
            })}
          </div>
        </section>

        <aside className="dine-panel card bento p-4">
          {!selectedTable ? (
            <p className="muted">Chọn bàn trên sơ đồ</p>
          ) : !orderId ? (
            <>
              <h3 className="font-extrabold text-xl">{selectedTable.name}</h3>
              <p className="muted">{selectedTable.status}</p>
              <button type="button" className="btn btn-primary w-full mt-4" disabled={disabled} onClick={() => run(() => openTable(selectedTable))}>
                Mở bàn
              </button>
            </>
          ) : (
            <>
              <header className="mb-3">
                <h3 className="font-extrabold text-xl">{selectedTable.name}</h3>
                <p className="text-2xl font-black mt-1">{order ? vnd(order.grandTotal) : '…'}</p>
                {order?.isSplitHost && <p className="badge b-warn mt-1">Bill chia — thanh toán từng phần con</p>}
              </header>

              <div className="dine-lines max-h-48 overflow-auto mb-3">
                {order?.lines.map((line) => {
                  const st = line.kitchenLineStatus ?? 'NEW';
                  const canVoid = ['SENT', 'IN_PROGRESS', 'DONE'].includes(st);
                  return (
                    <div key={line.id} className="dine-line-row">
                      <label className="flex gap-2 items-start">
                        <input
                          type="checkbox"
                          checked={selectedLineIds.has(line.id)}
                          onChange={(e) => {
                            const n = new Set(selectedLineIds);
                            if (e.target.checked) n.add(line.id);
                            else n.delete(line.id);
                            setSelectedLineIds(n);
                          }}
                        />
                        <span>
                          <strong>{line.itemName}</strong>
                          {line.variantName ? ` (${line.variantName})` : ''} ×{line.qty}
                          <br />
                          <small className="muted">{st}</small>
                        </span>
                      </label>
                      <div className="flex flex-wrap gap-1 justify-end">
                        {st === 'NEW' && (
                          <button
                            type="button"
                            className="btn btn-ghost text-xs"
                            disabled={disabled}
                            onClick={() =>
                              run(async () => {
                                await api(`/pos/orders/${orderId}/lines/${line.id}`, { method: 'DELETE' });
                                await loadOrder(orderId!);
                              })
                            }
                          >
                            Xoá
                          </button>
                        )}
                        {(st === 'NEW' || st === 'HELD') && (
                          <button type="button" className="btn btn-ghost text-xs" disabled={disabled} onClick={() => run(() => toggleHold(line))}>
                            {st === 'HELD' ? 'Bắn' : 'Giữ'}
                          </button>
                        )}
                        {st === 'NEW' && (
                          <button type="button" className="btn btn-ghost text-xs" disabled={disabled} onClick={() => run(() => sendKitchen([line.id]))}>
                            Gửi
                          </button>
                        )}
                        {canVoid && (
                          <button type="button" className="btn btn-ghost text-xs" disabled={disabled} onClick={() => setVoidLine(line)}>
                            Huỷ
                          </button>
                        )}
                        {st !== 'NEW' && st !== 'VOIDED' && (
                          <button type="button" className="btn btn-ghost text-xs" disabled={disabled} onClick={() => setRemakeLine(line)}>
                            Remake
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap gap-2 mb-3">
                <button type="button" className="btn btn-primary flex-1" disabled={disabled} onClick={() => setPicker(menuItems[0] ?? null)}>
                  Gọi món
                </button>
                <button type="button" className="btn flex-1" disabled={disabled || unsentCount === 0} onClick={() => run(() => sendKitchen())}>
                  Gửi bếp {unsentCount ? `(${unsentCount})` : ''}
                </button>
              </div>

              <button
                type="button"
                className="btn w-full mb-2"
                disabled={disabled || unsentCount > 0}
                title={unsentCount > 0 ? `Còn ${unsentCount} món chưa gửi bếp` : undefined}
                onClick={() => run(() => interim())}
              >
                Tạm tính
              </button>

              <div className="flex flex-wrap gap-2 mb-2">
                <button type="button" className="btn btn-ghost text-sm" disabled={disabled} onClick={() => setFloorMode('transfer')}>
                  Chuyển bàn
                </button>
                <button type="button" className="btn btn-ghost text-sm" disabled={disabled} onClick={() => setFloorMode('merge')}>
                  Gộp bàn
                </button>
                <button
                  type="button"
                  className="btn btn-ghost text-sm"
                  disabled={disabled || selectedLineIds.size === 0}
                  onClick={() => run(() => splitOrderLines())}
                >
                  Tách dòng
                </button>
                <button type="button" className="btn btn-ghost text-sm" disabled={disabled || order?.isSplitHost} onClick={() => setSplitOpen(true)}>
                  Chia bill
                </button>
              </div>

              <button type="button" className="btn btn-ghost text-sm w-full mb-2" disabled={disabled} onClick={() => setTipOpen(true)}>
                Thêm tip
              </button>

              {!order?.isSplitHost && (
                <button
                  type="button"
                  className="btn btn-primary w-full"
                  disabled={disabled || order?.status === 'PAID'}
                  onClick={() => {
                    setPayTarget(order);
                    setCashAmount(Number(order?.grandTotal ?? 0));
                  }}
                >
                  Thanh toán
                </button>
              )}

              {splitParts.length > 0 && (
                <div className="mt-3 border-t pt-3">
                  <strong>Bill con</strong>
                  {splitParts.map((p) => (
                    <button
                      key={p.order.id}
                      type="button"
                      className="btn w-full mt-2"
                      disabled={disabled || p.order.status === 'PAID'}
                      onClick={() => {
                        setPayTarget(p.order);
                        setCashAmount(p.targetAmount);
                      }}
                    >
                      {p.order.orderNo} · {vnd(p.targetAmount)} {p.order.status === 'PAID' ? '✓' : ''}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </aside>

        <section className="dine-menu card bento p-3">
          <div className="flex gap-2 flex-wrap mb-2">
            {menu?.categories.map((c) => (
              <button key={c.id} type="button" className={`btn ${menuCat === c.id ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setMenuCat(c.id)}>
                {c.name}
              </button>
            ))}
          </div>
          <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(120px,1fr))' }}>
            {menuItems.map((it) => (
              <button
                key={it.id}
                type="button"
                className="dine-menu-item"
                disabled={disabled || soldOutIds.has(it.id) || !it.isAvailable}
                onClick={() => {
                  setPicker(it);
                  const v = it.variants.find((x) => x.isDefault) ?? it.variants[0];
                  setPickedVariant(v?.id ?? '');
                }}
              >
                <span>{it.name}</span>
                {soldOutIds.has(it.id) && <small>Hết</small>}
              </button>
            ))}
          </div>
        </section>
      </div>

      {picker && (
        <div className="dine-modal-backdrop" onClick={() => setPicker(null)}>
          <div className="dine-modal card p-4" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-bold">{picker.name}</h3>
            {picker.variants.length > 1 && (
              <div className="flex gap-2 flex-wrap my-3">
                {picker.variants.map((v) => (
                  <button key={v.id} type="button" className={`btn ${pickedVariant === v.id ? 'btn-primary' : ''}`} onClick={() => setPickedVariant(v.id)}>
                    {v.name} {vnd(v.price)}
                  </button>
                ))}
              </div>
            )}
            <button type="button" className="btn btn-primary w-full" disabled={disabled || !pickedVariant} onClick={() => run(() => addLine(picker, pickedVariant))}>
              Thêm vào bill
            </button>
          </div>
        </div>
      )}

      {voidLine && (
        <div className="dine-modal-backdrop">
          <div className="dine-modal card p-4">
            <h3 className="font-bold">Huỷ món đã gửi</h3>
            <p>{voidLine.itemName}</p>
            <p className="badge b-warn my-2">
              Hao hụt dự kiến: {(wasteRatioForStatus(voidLine.kitchenLineStatus ?? 'SENT') * 100).toFixed(0)}%
            </p>
            <select className="input my-2" value={voidReason} onChange={(e) => setVoidReason(e.target.value)}>
              {VOID_REASONS.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
            <input className="input" placeholder="PIN quản lý" value={voidPin} onChange={(e) => setVoidPin(e.target.value)} />
            <div className="flex gap-2 mt-3">
              <button type="button" className="btn flex-1" onClick={() => setVoidLine(null)}>
                Đóng
              </button>
              <button type="button" className="btn btn-primary flex-1" disabled={disabled} onClick={() => run(() => confirmVoid())}>
                Xác nhận huỷ
              </button>
            </div>
          </div>
        </div>
      )}

      {remakeLine && (
        <div className="dine-modal-backdrop">
          <div className="dine-modal card p-4">
            <h3 className="font-bold">Remake</h3>
            <p>{remakeLine.itemName}</p>
            <input className="input mt-2" placeholder="Lý do remake" value={remakeReason} onChange={(e) => setRemakeReason(e.target.value)} />
            <div className="flex gap-2 mt-3">
              <button type="button" className="btn flex-1" onClick={() => setRemakeLine(null)}>
                Đóng
              </button>
              <button type="button" className="btn btn-primary flex-1" disabled={disabled} onClick={() => run(() => confirmRemake())}>
                Gửi remake
              </button>
            </div>
          </div>
        </div>
      )}

      {splitOpen && order && (
        <div className="dine-modal-backdrop">
          <div className="dine-modal card p-4 max-w-md">
            <h3 className="font-bold">Chia bill</h3>
            <select className="input my-2" value={splitMode} onChange={(e) => setSplitMode(e.target.value as typeof splitMode)}>
              <option value="BY_HEAD">Theo đầu người</option>
              <option value="BY_AMOUNT">Theo số tiền (chia đều)</option>
              <option value="BY_ITEM">Theo món</option>
            </select>
            {splitMode !== 'BY_ITEM' ? (
              <>
                <label>Số phần</label>
                <input className="input" type="number" min={2} value={splitCount} onChange={(e) => setSplitCount(Number(e.target.value))} />
                <p className="text-sm mt-2">{splitPreview.map((a, i) => `Phần ${i + 1}: ${vnd(a)}`).join(' · ')}</p>
              </>
            ) : (
              <p className="text-sm muted">Gán món vào phần 1 / 2 bằng checkbox trên bill (mở rộng bucket ở bản sau). Dùng BY_HEAD để nhanh.</p>
            )}
            {splitMode === 'BY_ITEM' && order.lines.length > 0 && (
              <ul className="text-sm mt-2 max-h-40 overflow-auto">
                {order.lines.map((line) => (
                  <li key={line.id} className="flex items-center gap-2 py-1">
                    <span className="flex-1">{line.itemName}</span>
                    <select
                      className="input text-xs"
                      value={splitBuckets[0].includes(line.id) ? '0' : splitBuckets[1]?.includes(line.id) ? '1' : ''}
                      onChange={(e) => {
                        const idx = Number(e.target.value);
                        const next = [[...splitBuckets[0]], [...(splitBuckets[1] ?? [])]];
                        next[0] = next[0].filter((id) => id !== line.id);
                        next[1] = next[1].filter((id) => id !== line.id);
                        if (!Number.isNaN(idx)) next[idx].push(line.id);
                        setSplitBuckets(next);
                      }}
                    >
                      <option value="">—</option>
                      <option value="0">Phần 1</option>
                      <option value="1">Phần 2</option>
                    </select>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex gap-2 mt-3">
              <button type="button" className="btn flex-1" onClick={() => setSplitOpen(false)}>
                Huỷ
              </button>
              <button
                type="button"
                className="btn btn-primary flex-1"
                disabled={disabled || (splitMode === 'BY_ITEM' && (!splitBuckets[0].length || !splitBuckets[1]?.length))}
                onClick={() => run(() => confirmSplitBill())}
              >
                Chia
              </button>
            </div>
          </div>
        </div>
      )}

      {tipOpen && (
        <div className="dine-modal-backdrop">
          <div className="dine-modal card p-4">
            <h3 className="font-bold">Tip</h3>
            <input className="input" type="number" value={tipAmount} onChange={(e) => setTipAmount(Number(e.target.value))} />
            <select className="input mt-2" value={tipPool} onChange={(e) => setTipPool(e.target.value as 'PERSONAL' | 'SHARED')}>
              <option value="SHARED">Quỹ chung</option>
              <option value="PERSONAL">Nhân viên</option>
            </select>
            {tipPool === 'PERSONAL' && (
              <select className="input mt-2" value={tipEmployeeId} onChange={(e) => setTipEmployeeId(e.target.value)}>
                <option value="">Chọn NV</option>
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.fullName}
                  </option>
                ))}
              </select>
            )}
            <button type="button" className="btn btn-primary w-full mt-3" disabled={disabled} onClick={() => run(() => submitTip())}>
              Lưu tip
            </button>
          </div>
        </div>
      )}

      {payTarget && (
        <div className="dine-modal-backdrop">
          <div className="dine-modal card p-4">
            <h3 className="font-bold">Thanh toán · {vnd(payAmount)}</h3>
            <label className="text-sm">Chuyển khoản / QR</label>
            <input className="input" type="number" value={qrAmount} onChange={(e) => setQrAmount(Number(e.target.value))} />
            <label className="text-sm mt-2">Tiền mặt (phần còn lại)</label>
            <input className="input" type="number" value={cashAmount} onChange={(e) => setCashAmount(Number(e.target.value))} />
            <button type="button" className="btn btn-primary w-full mt-3" disabled={disabled} onClick={() => run(() => submitPay())}>
              Xác nhận thanh toán
            </button>
            <button type="button" className="btn btn-ghost w-full mt-2" onClick={() => setPayTarget(null)}>
              Đóng
            </button>
          </div>
        </div>
      )}

      <style jsx>{`
        .dine-grid {
          display: grid;
          grid-template-columns: 1.1fr 0.9fr;
          gap: 16px;
        }
        @media (min-width: 1100px) {
          .dine-grid {
            grid-template-columns: 1fr 360px 320px;
          }
        }
        .dine-floor-canvas {
          position: relative;
          min-height: 420px;
          border-radius: 24px;
          background: linear-gradient(160deg, #0f172a 0%, #1e293b 50%, #0f172a 100%);
          border: 1px solid #334155;
          overflow: hidden;
        }
        .dine-table-tile {
          position: absolute;
          min-width: 92px;
          min-height: 76px;
          border-radius: 18px;
          border: 2px solid;
          color: #fff;
          font-weight: 800;
          padding: 8px;
          text-align: left;
          display: flex;
          flex-direction: column;
          gap: 2px;
        }
        .dine-table-name {
          font-size: 14px;
        }
        .dine-table-amt {
          font-size: 11px;
          opacity: 0.95;
        }
        .dine-table-meta {
          font-size: 10px;
          opacity: 0.85;
        }
        .dine-panel {
          align-self: start;
        }
        .dine-line-row {
          display: flex;
          justify-content: space-between;
          gap: 8px;
          padding: 8px 0;
          border-bottom: 1px solid var(--border);
          font-size: 13px;
        }
        .dine-menu {
          grid-column: 1 / -1;
        }
        @media (min-width: 1100px) {
          .dine-menu {
            grid-column: auto;
            align-self: start;
            max-height: 70vh;
            overflow: auto;
          }
        }
        .dine-menu-item {
          padding: 12px;
          border-radius: 16px;
          background: var(--p-sky);
          font-weight: 700;
          text-align: left;
          border: 1px solid var(--border);
        }
        .dine-menu-item:disabled {
          opacity: 0.45;
        }
        .dine-modal-backdrop {
          position: fixed;
          inset: 0;
          background: rgba(15, 23, 42, 0.55);
          display: grid;
          place-items: center;
          z-index: 60;
          padding: 16px;
        }
        .dine-modal {
          width: min(420px, 100%);
        }
      `}</style>
    </div>
  );
}
