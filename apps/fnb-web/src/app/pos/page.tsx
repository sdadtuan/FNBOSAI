'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, clearSession, getToken, getUser, SessionUser, vnd } from '@/lib/api';
import { DineInPos } from '@/components/DineInPos';
import type { SaasMe } from '@/lib/entitlements';
import {
  cacheMenu,
  enqueueBill,
  getDeviceId,
  listQueue,
  OfflineBill,
  readCart,
  readMenu,
  removeQueued,
  saveCart,
} from '@/lib/offline';

type Option = { id: string; name: string; priceDelta: number; isDefault: boolean };
type Group = {
  id: string;
  name: string;
  selectionType: 'SINGLE' | 'MULTI';
  minSelect: number;
  maxSelect: number;
  isRequired: boolean;
  options: Option[];
};
type Variant = { id: string; name: string; price: number; isDefault: boolean; isAvailable: boolean };
type Item = {
  id: string;
  sku: string;
  name: string;
  isAvailable: boolean;
  variants: Variant[];
  optionGroups: Group[];
};
type Menu = {
  branch: { id: string; name: string };
  posServiceMode?: 'PREPAID' | 'POSTPAID';
  pricing?: { vatPercent: number; roundingUnit: number };
  categories: { id: string; name: string; items: Item[] }[];
};
type CartLine = {
  key: string;
  menuItemId: string;
  variantId: string;
  optionIds: string[];
  qty: number;
  name: string;
  size: string;
  optionLabel: string;
  unitPrice: number;
};
type Shift = { id: string; status: string; openingCash: number };
type Order = {
  id: string;
  orderNo: string;
  clientOrderId?: string;
  status: string;
  subtotal?: number;
  discountTotal?: number;
  grandTotal: number;
  orderType: string;
  voucherId?: string | null;
  discounts?: { id: string; name: string; amount: number }[];
  lines: {
    id: string;
    itemName: string;
    variantName: string;
    qty: number;
    lineTotal: number;
    menuItemId: string;
    variantId: string | null;
    unitPrice: number;
    comboId?: string | null;
    comboInstanceId?: string | null;
    note?: string | null;
    options: { optionId: string; nameSnapshot: string }[];
  }[];
};
type ComboOption = { id: string; name: string; price: number; items: { qty: number; menuItem: { name: string } }[] };
type ComboPick = { key: string; comboId: string; name: string; price: number };

const DENOMS = [500000, 200000, 100000, 50000, 20000, 10000, 5000, 2000, 1000];

export default function PosPage() {
  const [user] = useState<SessionUser | null>(() => getUser());
  const branchId = user?.branchId || user?.branchIds[0] || '';
  const [menu, setMenu] = useState<Menu | null>(null);
  const [catId, setCatId] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [orderType, setOrderType] = useState<'DINE_IN' | 'TAKEAWAY'>('TAKEAWAY');
  const [shift, setShift] = useState<Shift | null>(null);
  const [openingCash, setOpeningCash] = useState(500000);
  const [msg, setMsg] = useState('');
  const [online, setOnline] = useState(true);
  const [pending, setPending] = useState(0);
  const [picker, setPicker] = useState<Item | null>(null);
  const [variantId, setVariantId] = useState('');
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [payOpen, setPayOpen] = useState(false);
  const [cashTendered, setCashTendered] = useState(0);
  const [qrAmount, setQrAmount] = useState(0);
  const [held, setHeld] = useState<Order[]>([]);
  const [bills, setBills] = useState<Order[]>([]);
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<'sell' | 'dine' | 'shift' | 'bills'>('sell');
  const [counts, setCounts] = useState<Record<number, number>>({});
  const [managerPin, setManagerPin] = useState('');
  const [voidReason, setVoidReason] = useState('');
  const [voidPin, setVoidPin] = useState('');
  const [voidPrep, setVoidPrep] = useState<'QUEUED' | 'IN_PROGRESS' | 'DONE'>('QUEUED');
  const [paying, setPaying] = useState(false);
  const syncing = useRef(false);
  const [cartKey, setCartKey] = useState(() => crypto.randomUUID());
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const recalledOrderId = activeOrderId;
  const [stockWarn, setStockWarn] = useState<{ name: string; qtyBase: number; minQty: number }[]>([]);
  const [combos, setCombos] = useState<ComboOption[]>([]);
  const [comboPicks, setComboPicks] = useState<ComboPick[]>([]);
  const [comboOpen, setComboOpen] = useState(false);
  const [voucherCode, setVoucherCode] = useState('');
  const [quote, setQuote] = useState<Order | null>(null);
  const [saasReadOnly, setSaasReadOnly] = useState(false);
  const deviceId = typeof window !== 'undefined' ? getDeviceId() : 'ssr';

  const persistCart = useCallback(
    async (next: CartLine[]) => {
      setCart(next);
      if (user) await saveCart(user.tenantId, branchId, deviceId, next);
    },
    [user, branchId, deviceId],
  );

  const refreshPending = useCallback(async () => {
    if (!user) return;
    const queue = await listQueue(user.tenantId, branchId, deviceId);
    setPending(queue.length);
  }, [user, branchId, deviceId]);

  const syncQueue = useCallback(async () => {
    if (!user || !navigator.onLine || syncing.current) return;
    syncing.current = true;
    try {
      const queue = await listQueue(user.tenantId, branchId, deviceId);
      for (const bill of queue) {
        try {
          await api('/pos/orders/sync', { method: 'POST', body: JSON.stringify(bill) });
          await removeQueued(user.tenantId, branchId, deviceId, bill.idempotencyKey);
        } catch (err) {
          setMsg(err instanceof Error ? err.message : 'Đồng bộ bill offline thất bại');
        }
      }
      await refreshPending();
    } finally {
      syncing.current = false;
    }
  }, [user, branchId, deviceId, refreshPending]);

  useEffect(() => {
    if (!user) {
      window.location.href = '/pos/pin';
      return;
    }
    const on = () => {
      setOnline(true);
      syncQueue().catch((e) => setMsg(e.message));
    };
    const off = () => setOnline(false);
    setOnline(navigator.onLine);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    (async () => {
      try {
        const current = await api<Shift | null>(`/pos/shifts/current?branchId=${branchId}`);
        setShift(current);
        if (current) localStorage.setItem(`fnb_shift_${branchId}`, JSON.stringify(current));
        await syncQueue();
        const data = await api<Menu>(`/pos/branches/${branchId}/menu`);
        setMenu(data);
        api<SaasMe>('/saas/me').then((me) => setSaasReadOnly(Boolean(me.readOnly))).catch(() => setSaasReadOnly(false));
        setCatId(data.categories[0]?.id ?? '');
        await cacheMenu(user.tenantId, branchId, deviceId, data);
        const savedDevice = localStorage.getItem(`fnb_device_${user.tenantCode}_${branchId}`);
        const creds = savedDevice ? (JSON.parse(savedDevice) as { deviceId: string; deviceToken: string }) : null;
        if (creds) {
          const ticketRes = await fetch('/api/print-bridge/offline-ticket', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Device-Id': creds.deviceId,
              'X-Device-Token': creds.deviceToken,
            },
            body: JSON.stringify({ branchId }),
          }).catch(() => null);
          if (ticketRes?.ok) {
            const ticketBody = (await ticketRes.json()) as { ticket?: string };
            if (ticketBody.ticket) localStorage.setItem(`fnb_print_ticket_${branchId}`, ticketBody.ticket);
          }
        }
        // Stock warnings belong to the INVENTORY module; selling must keep working when it is off.
        const warns = await api<{ name: string; qtyBase: number; minQty: number }[]>(
          `/pos/branches/${branchId}/stock-warnings`,
        ).catch(() => []);
        setStockWarn(warns);
        // Combos are a PROMOTIONS feature; a disabled module simply hides the picker.
        api<ComboOption[]>(`/combos?branchId=${branchId}&active=1`).then(setCombos).catch(() => setCombos([]));
      } catch {
        const cached = await readMenu<Menu>(user.tenantId, branchId, deviceId);
        if (cached) {
          setMenu(cached);
          setCatId(cached.categories[0]?.id ?? '');
        }
        setOnline(false);
        const savedShift = localStorage.getItem(`fnb_shift_${branchId}`);
        if (savedShift) setShift(JSON.parse(savedShift) as Shift);
      }
      const saved = await readCart<CartLine[]>(user.tenantId, branchId, deviceId);
      if (saved) setCart(saved);
      await refreshPending();
    })();
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, [branchId, deviceId, refreshPending, syncQueue, user]);

  const items = menu?.categories.find((c) => c.id === catId)?.items ?? [];
  const subtotal = cart.reduce((s, l) => s + l.unitPrice * l.qty, 0) + comboPicks.reduce((s, c) => s + c.price, 0);
  const vatPercent = menu?.pricing?.vatPercent ?? 8;
  const roundingUnit = menu?.pricing?.roundingUnit ?? 1000;
  const tax = Math.round(subtotal * (vatPercent / 100));
  const grand = Math.round((subtotal + tax) / roundingUnit) * roundingUnit;
  const payable = quote ? Number(quote.grandTotal) : grand;

  useEffect(() => {
    setQuote(null);
  }, [cart, comboPicks, voucherCode, orderType]);

  /**
   * Pushes the cart (lines, combos, voucher) to the server order so promotions are priced by the
   * server engine (BR-03/BR-04). Returns the order id.
   */
  async function syncServerOrder(): Promise<string> {
    const apiLines = cart.map((l) => ({ menuItemId: l.menuItemId, variantId: l.variantId, optionIds: l.optionIds, qty: l.qty }));
    let orderId = activeOrderId;
    if (orderId) {
      await api(`/pos/orders/${orderId}`, { method: 'PATCH', body: JSON.stringify({ orderType }) });
      if (apiLines.length) {
        await api(`/pos/orders/${orderId}/lines/replace`, { method: 'POST', body: JSON.stringify({ lines: apiLines }) });
      } else {
        const current = await api<Order>(`/pos/orders/${orderId}`);
        for (const line of current.lines) {
          await api(`/pos/orders/${orderId}/lines/${line.id}`, { method: 'DELETE' }).catch(() => undefined);
        }
      }
    } else {
      const order = await api<Order>('/pos/orders', {
        method: 'POST',
        body: JSON.stringify({ branchId, orderType, clientOrderId: cartKey, idempotencyKey: cartKey, lines: apiLines }),
      });
      orderId = order.id;
      setActiveOrderId(orderId);
    }
    for (const pick of comboPicks) {
      await api(`/pos/orders/${orderId}/combos`, { method: 'POST', body: JSON.stringify({ comboId: pick.comboId }) });
    }
    const code = voucherCode.trim().toUpperCase();
    if (code) {
      await api(`/pos/orders/${orderId}/voucher`, { method: 'POST', body: JSON.stringify({ code }) });
    } else {
      const current = await api<Order>(`/pos/orders/${orderId}`);
      if (current.voucherId) await api(`/pos/orders/${orderId}/voucher`, { method: 'DELETE' });
      else await api(`/pos/orders/${orderId}/reprice`, { method: 'POST' });
    }
    return orderId;
  }

  async function previewPromotions() {
    if (!cart.length && !comboPicks.length) return null;
    const orderId = await syncServerOrder();
    const order = await api<Order>(`/pos/orders/${orderId}`);
    setQuote(order);
    return order;
  }

  async function openPayment() {
    setMsg('');
    let total = grand;
    if (online) {
      try {
        const order = await previewPromotions();
        if (order) total = Number(order.grandTotal);
      } catch (err) {
        setMsg(err instanceof Error ? err.message : 'Không tính được khuyến mãi');
        return;
      }
    } else if (comboPicks.length || voucherCode.trim()) {
      setMsg('Combo và voucher cần kết nối mạng; hãy bỏ combo/voucher để bán offline.');
      return;
    }
    setCashTendered(total);
    setQrAmount(0);
    setPayOpen(true);
  }

  function openPicker(item: Item) {
    if (!item.isAvailable) return;
    const variant = item.variants.find((v) => v.isDefault && v.isAvailable) ?? item.variants.find((v) => v.isAvailable);
    const defaults: Record<string, string[]> = {};
    for (const g of item.optionGroups) {
      defaults[g.id] = g.options.filter((o) => o.isDefault).map((o) => o.id).slice(0, g.maxSelect);
    }
    setPicker(item);
    setVariantId(variant?.id ?? '');
    setPicked(defaults);
  }

  function addConfigured() {
    if (!picker) return;
    const started = performance.now();
    const variant = picker.variants.find((v) => v.id === variantId);
    const optionIds = Object.values(picked).flat();
    const optionDelta = picker.optionGroups
      .flatMap((g) => g.options)
      .filter((o) => optionIds.includes(o.id))
      .reduce((s, o) => s + o.priceDelta, 0);
    const labels = picker.optionGroups
      .flatMap((g) => g.options.filter((o) => optionIds.includes(o.id)).map((o) => o.name))
      .join(', ');
    const line: CartLine = {
      key: crypto.randomUUID(),
      menuItemId: picker.id,
      variantId: variant?.id ?? '',
      optionIds,
      qty: 1,
      name: picker.name,
      size: variant?.name ?? '',
      optionLabel: labels,
      unitPrice: (variant?.price ?? 0) + optionDelta,
    };
    persistCart([...cart, line]);
    setPicker(null);
    const elapsed = performance.now() - started;
    if (elapsed > 100) setMsg(`Thêm món mất ${elapsed.toFixed(0)} ms`);
  }

  async function openShift() {
    const row = await api<Shift>('/pos/shifts/open', {
      method: 'POST',
      body: JSON.stringify({ branchId, openingCash }),
    });
    setShift(row);
    localStorage.setItem(`fnb_shift_${branchId}`, JSON.stringify(row));
    setMsg('Đã mở ca');
  }

  async function checkout(offlineCash = false) {
    if (!user || (!cart.length && !comboPicks.length) || paying) return;
    setPaying(true);
    const clientOrderId = cartKey;
    const idempotencyKey = cartKey;
    const lines = cart.map((l) => ({
      menuItemId: l.menuItemId,
      variantId: l.variantId,
      optionIds: l.optionIds,
      qty: l.qty,
      name: l.name,
      unitPrice: l.unitPrice,
    }));
    if (!online || offlineCash) {
      if (comboPicks.length || voucherCode.trim()) {
        setPaying(false);
        setMsg('Combo và voucher cần kết nối mạng; hãy bỏ combo/voucher để bán offline.');
        return;
      }
      const bill: OfflineBill = {
        idempotencyKey,
        clientOrderId,
        branchId,
        orderType,
        lines,
        clientGrandTotal: grand,
        payments: [{ method: 'CASH', amount: grand, tendered: cashTendered || grand }],
        createdAt: new Date().toISOString(),
      };
      await enqueueBill(user.tenantId, branchId, deviceId, bill);
      await persistCart([]);
      setCartKey(crypto.randomUUID());
      setPayOpen(false);
      await refreshPending();
      try {
        const savedDevice = user ? localStorage.getItem(`fnb_device_${user.tenantCode}_${branchId}`) : null;
        const creds = savedDevice ? (JSON.parse(savedDevice) as { deviceId: string; deviceToken: string }) : null;
        if (creds) {
          const ticketRes = await fetch('/api/print-bridge/offline-ticket', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Device-Id': creds.deviceId,
              'X-Device-Token': creds.deviceToken,
            },
            body: JSON.stringify({ branchId }),
          }).catch(() => null);
          if (ticketRes?.ok) {
            const ticketBody = (await ticketRes.json()) as { ticket?: string };
            if (ticketBody.ticket) localStorage.setItem(`fnb_print_ticket_${branchId}`, ticketBody.ticket);
          }
        }
        await fetch('/print-bridge/print', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}),
            ...(creds ? { 'X-Device-Id': creds.deviceId, 'X-Device-Token': creds.deviceToken } : {}),
            ...(localStorage.getItem(`fnb_print_ticket_${branchId}`) ? { 'X-Print-Ticket': localStorage.getItem(`fnb_print_ticket_${branchId}`)! } : {}),
          },
          body: JSON.stringify({
            id: bill.idempotencyKey,
            branchId,
            jobType: 'RECEIPT',
            payloadJson: {
              title: 'HOÁ ĐƠN OFFLINE',
              orderNo: bill.clientOrderId.slice(0, 8),
              lines: bill.lines.map((l) => ({
                name: l.name,
                qty: l.qty,
                lineTotal: l.unitPrice * l.qty,
              })),
              grandTotal: bill.clientGrandTotal,
              payments: bill.payments,
            },
          }),
        });
        setMsg('Đã lưu bill offline, đã gửi lệnh in LAN. Sẽ đồng bộ khi có mạng.');
      } catch {
        setMsg('Đã lưu bill offline. Máy in LAN chưa nhận lệnh; sẽ đồng bộ khi có mạng.');
      }
      setPaying(false);
      return;
    }
    const orderId = await syncServerOrder();
    const fresh = await api<Order>(`/pos/orders/${orderId}`);
    const payments = [];
    if (qrAmount > 0) payments.push({ method: 'BANK_QR', amount: qrAmount, referenceNo: 'MANUAL' });
    const cashPart = Number(fresh.grandTotal) - qrAmount;
    if (cashPart > 0) payments.push({ method: 'CASH', amount: cashPart, tendered: cashTendered || cashPart });
    const paid = await api<Order>(`/pos/orders/${orderId}/pay`, {
      method: 'POST',
      body: JSON.stringify({ idempotencyKey: `${idempotencyKey}:pay`, payments, clientGrandTotal: Number(fresh.grandTotal) }),
    });
    await persistCart([]);
    setComboPicks([]);
    setVoucherCode('');
    setActiveOrderId(null);
    setCartKey(crypto.randomUUID());
    setPayOpen(false);
    setPaying(false);
    setMsg(`Đã thanh toán ${paid.orderNo}`);
  }

  async function holdCart() {
    if (!cart.length && !comboPicks.length) return;
    const orderId = await syncServerOrder();
    const heldOrder = await api<Order>(`/pos/orders/${orderId}/hold`, { method: 'POST' });
    await persistCart([]);
    setComboPicks([]);
    setVoucherCode('');
    setActiveOrderId(null);
    setCartKey(crypto.randomUUID());
    setMsg(`Đã treo ${heldOrder.orderNo}`);
  }

  async function loadHeld() {
    const rows = await api<Order[]>(`/pos/orders?branchId=${branchId}&status=HELD`);
    setHeld(rows);
  }

  async function recall(id: string) {
    const order = await api<Order>(`/pos/orders/${id}/recall`, { method: 'POST' });
    const picks = new Map<string, ComboPick>();
    for (const line of order.lines) {
      if (!line.comboId) continue;
      const key = line.comboInstanceId ?? line.id;
      const pick = picks.get(key) ?? { key, comboId: line.comboId, name: line.note ?? 'Combo', price: 0 };
      pick.price += Number(line.lineTotal);
      picks.set(key, pick);
    }
    setComboPicks([...picks.values()]);
    if (order.orderType === 'DINE_IN' || order.orderType === 'TAKEAWAY') setOrderType(order.orderType);
    const next: CartLine[] = order.lines.filter((line) => !line.comboId).map((line) => ({
      key: crypto.randomUUID(),
      menuItemId: line.menuItemId,
      variantId: line.variantId ?? '',
      optionIds: line.options.map((o) => o.optionId),
      qty: line.qty,
      name: line.itemName,
      size: line.variantName ?? '',
      optionLabel: line.options.map((o) => o.nameSnapshot).join(', '),
      unitPrice: Number(line.unitPrice),
    }));
    await persistCart(next);
    setActiveOrderId(order.id);
    setCartKey(order.clientOrderId || crypto.randomUUID());
    setMsg('Đã gọi lại đơn treo');
    await loadHeld();
  }

  async function searchBills() {
    try {
      const rows = await api<Order[]>(`/pos/orders?branchId=${branchId}&q=${encodeURIComponent(q)}`);
      setBills(rows);
      setMsg(rows.length ? `Tìm thấy ${rows.length} bill` : 'Không có bill phù hợp');
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Không tìm được bill');
    }
  }

  async function voidBill(id: string) {
    await api(`/pos/orders/${id}/void`, {
      method: 'POST',
      body: JSON.stringify({ type: 'VOID', reasonText: voidReason, managerPin: voidPin, prepStatus: voidPrep }),
    });
    setMsg('Đã huỷ bill');
    await searchBills();
  }

  async function cancelBill(id: string) {
    await api(`/pos/orders/${id}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reasonText: voidReason || 'Huỷ đơn mở' }),
    });
    setMsg('Đã huỷ đơn mở');
    await searchBills();
  }

  async function closeShift() {
    if (!shift) return;
    await syncQueue();
    const payload = {
      counts: DENOMS.map((d) => ({ denomination: d, quantity: counts[d] || 0 })),
      pendingOfflineCount: pending,
      managerPin: managerPin || undefined,
    };
    await api(`/pos/shifts/${shift.id}/close`, { method: 'POST', body: JSON.stringify(payload) });
    setShift(null);
    localStorage.removeItem(`fnb_shift_${branchId}`);
    setMsg('Đã đóng ca');
  }

  const change = Math.max(0, (cashTendered || 0) - (payable - qrAmount));

  if (!user) return null;

  if (!shift) {
    return (
      <main className="min-h-screen p-6 grid place-items-center" style={{ background: 'var(--bg)' }}>
        <div className="card w-full max-w-lg p-8">
          <h1 className="text-3xl font-extrabold">Mở ca bán hàng</h1>
          <p className="mt-2" style={{ color: 'var(--text-2)' }}>{user.fullName} · {menu?.branch.name}</p>
          <label className="block mt-6 font-bold">Tiền đầu ca</label>
          <input className="input mt-2" type="number" value={openingCash} onChange={(e) => setOpeningCash(Number(e.target.value))} />
          <button className="btn btn-primary w-full mt-6" onClick={() => openShift().catch((e) => setMsg(e.message))}>Mở ca</button>
          <p className="mt-3 font-bold">{msg}</p>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen p-4" style={{ background: 'var(--bg)' }}>
      <header className="flex flex-wrap gap-3 items-center justify-between mb-4">
        <div>
          <h1 className="text-2xl font-extrabold">POS {menu?.branch.name}</h1>
          <p className="font-semibold" style={{ color: 'var(--text-2)' }}>
            {user.fullName} · {online ? 'Online' : 'Offline'} · Chờ đồng bộ: {pending}
          </p>
        </div>
        <div className="flex gap-2">
          <button className="btn" onClick={() => setTab('sell')}>Bán hàng</button>
          {menu?.posServiceMode === 'POSTPAID' && (
            <button className="btn" onClick={() => setTab('dine')}>Nhà hàng</button>
          )}
          <button className="btn" onClick={() => { setTab('shift'); }}>Ca/Quỹ</button>
          <button className="btn" onClick={() => { setTab('bills'); void searchBills(); }}>Bill</button>
          <button className="btn btn-ghost" onClick={() => { clearSession(); window.location.href = '/pos/pin'; }}>Khoá</button>
        </div>
      </header>
      {msg && <div className="badge b-warn mb-3">{msg}</div>}
      {stockWarn.length > 0 && (
        <div className="badge b-warn mb-3">
          Tồn thấp: {stockWarn.map((w) => `${w.name} (${w.qtyBase}/${w.minQty})`).join(', ')}
        </div>
      )}

      {tab === 'dine' && menu?.posServiceMode === 'POSTPAID' && branchId && (
        <DineInPos branchId={branchId} readOnly={saasReadOnly} />
      )}

      {tab === 'sell' && (
        <div className="grid gap-4" style={{ gridTemplateColumns: '1.4fr 0.8fr' }}>
          <section className="card p-4">
            <div className="flex gap-2 flex-wrap mb-4">
              {menu?.categories.map((c) => (
                <button key={c.id} className={`btn ${catId === c.id ? 'btn-primary' : ''}`} onClick={() => setCatId(c.id)}>{c.name}</button>
              ))}
            </div>
            <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
              {items.map((item) => (
                <button
                  key={item.id}
                  className="rounded-[24px] p-4 text-left text-white min-h-[110px]"
                  style={{ background: item.isAvailable ? 'var(--g-food)' : '#bbb' }}
                  onClick={() => openPicker(item)}
                >
                  <div className="font-extrabold text-lg">{item.name}</div>
                  <div className="text-sm mt-2">{item.isAvailable ? vnd(item.variants.find((v) => v.isDefault)?.price ?? 0) : 'Tạm hết'}</div>
                </button>
              ))}
            </div>
          </section>
          <aside className="card p-4">
            <div className="flex gap-2 mb-3">
              <button className={`btn ${orderType === 'TAKEAWAY' ? 'btn-primary' : ''}`} onClick={() => setOrderType('TAKEAWAY')}>Mang đi</button>
              <button className={`btn ${orderType === 'DINE_IN' ? 'btn-primary' : ''}`} onClick={() => setOrderType('DINE_IN')}>Tại chỗ</button>
            </div>
            {cart.map((l) => (
              <div key={l.key} className="flex justify-between py-2 border-b" style={{ borderColor: 'var(--border)' }}>
                <div>
                  <div className="font-extrabold">{l.name} {l.size}</div>
                  <div className="text-xs" style={{ color: 'var(--text-3)' }}>{l.optionLabel}</div>
                </div>
                <div className="font-bold">{vnd(l.unitPrice * l.qty)}</div>
              </div>
            ))}
            {comboPicks.map((c) => (
              <div key={c.key} className="flex justify-between items-center py-2 border-b" style={{ borderColor: 'var(--border)' }}>
                <div className="font-extrabold">{c.name} <span className="badge b-ok">Combo</span></div>
                <div className="flex items-center gap-2">
                  <b>{vnd(c.price)}</b>
                  <button className="btn btn-ghost" style={{ padding: '4px 10px' }} onClick={() => setComboPicks(comboPicks.filter((x) => x.key !== c.key))}>✕</button>
                </div>
              </div>
            ))}
            {combos.length > 0 && (
              <button className="btn btn-ghost w-full mt-3" onClick={() => setComboOpen(true)}>+ Thêm combo</button>
            )}
            <div className="flex gap-2 mt-3">
              <input className="input" placeholder="Mã voucher" value={voucherCode} onChange={(e) => setVoucherCode(e.target.value.toUpperCase())} />
              <button className="btn" disabled={!online || (!cart.length && !comboPicks.length)} onClick={() => previewPromotions().catch((e) => setMsg(e.message))}>Áp KM</button>
            </div>
            {quote?.discounts?.map((d) => (
              <div key={d.id} className="flex justify-between text-sm font-bold mt-2" style={{ color: '#06694b' }}>
                <span>{d.name}</span><span>-{vnd(Number(d.amount))}</span>
              </div>
            ))}
            <div className="mt-4 font-extrabold text-xl">
              {quote ? <>Phải thu {vnd(payable)}</> : <>Tạm tính {vnd(grand)}</>}
            </div>
            {quote && Number(quote.discountTotal) > 0 && <div className="text-sm muted">Đã giảm {vnd(Number(quote.discountTotal))} (giá KM &gt; giá chi nhánh &gt; giá chuẩn)</div>}
            <div className="grid grid-cols-2 gap-2 mt-4">
              <button className="btn" onClick={() => holdCart().catch((e) => setMsg(e.message))}>Treo đơn</button>
              <button className="btn" onClick={() => loadHeld().catch((e) => setMsg(e.message))}>Đơn treo</button>
              <button className="btn btn-primary col-span-2" onClick={() => void openPayment()}>Thanh toán</button>
            </div>
            {held.map((h) => (
              <button key={h.id} className="btn w-full mt-2" onClick={() => recall(h.id)}>{h.orderNo}</button>
            ))}
          </aside>
        </div>
      )}

      {tab === 'shift' && (
        <section className="card p-6 max-w-2xl">
          <h2 className="text-2xl font-extrabold">Đóng ca</h2>
          <p className="mt-1">Bill chờ đồng bộ: {pending}</p>
          <div className="grid grid-cols-3 gap-2 mt-4">
            {DENOMS.map((d) => (
              <label key={d} className="font-bold">
                {vnd(d)}
                <input className="input mt-1" type="number" value={counts[d] || 0} onChange={(e) => setCounts({ ...counts, [d]: Number(e.target.value) })} />
              </label>
            ))}
          </div>
          <input className="input mt-4" placeholder="PIN quản lý nếu lệch quỹ" value={managerPin} onChange={(e) => setManagerPin(e.target.value)} />
          <button className="btn btn-primary mt-4" onClick={() => closeShift().catch((e) => setMsg(e.message))}>Đóng ca</button>
        </section>
      )}

      {tab === 'bills' && (
        <section className="card p-6">
          <div className="grid gap-2 mb-3">
            <input className="input" placeholder="Lý do huỷ" value={voidReason} onChange={(e) => setVoidReason(e.target.value)} />
            <input className="input" placeholder="PIN quản lý" value={voidPin} onChange={(e) => setVoidPin(e.target.value)} />
            <select className="input" value={voidPrep} onChange={(e) => setVoidPrep(e.target.value as 'QUEUED' | 'IN_PROGRESS' | 'DONE')}>
              <option value="QUEUED">Chưa pha</option>
              <option value="IN_PROGRESS">Đang pha</option>
              <option value="DONE">Đã pha xong</option>
            </select>
          </div>
          <div className="flex gap-2">
            <input className="input" placeholder="Tìm số bill" value={q} onChange={(e) => setQ(e.target.value)} />
            <button className="btn btn-primary" onClick={() => searchBills().catch((e) => setMsg(e.message))}>Tìm</button>
          </div>
          {bills.map((b) => (
            <div key={b.id} className="py-3 border-b flex items-center justify-between gap-2" style={{ borderColor: 'var(--border)' }}>
              <div className="font-extrabold">{b.orderNo} · {b.status} · {vnd(b.grandTotal)}</div>
              {b.status === 'PAID' && (
                <button className="btn" onClick={() => voidBill(b.id).catch((e) => setMsg(e.message))}>Huỷ bill</button>
              )}
              {(b.status === 'OPEN' || b.status === 'HELD') && (
                <button className="btn" onClick={() => cancelBill(b.id).catch((e) => setMsg(e.message))}>Huỷ đơn</button>
              )}
            </div>
          ))}
        </section>
      )}

      {picker && (
        <div className="fixed inset-0 bg-black/40 grid place-items-center p-4">
          <div className="card p-6 w-full max-w-lg">
            <h3 className="text-2xl font-extrabold">{picker.name}</h3>
            <div className="flex gap-2 mt-3">
              {picker.variants.map((v) => (
                <button key={v.id} className={`btn ${variantId === v.id ? 'btn-primary' : ''}`} disabled={!v.isAvailable} onClick={() => setVariantId(v.id)}>
                  {v.name} · {vnd(v.price)}
                </button>
              ))}
            </div>
            {picker.optionGroups.map((g) => (
              <div key={g.id} className="mt-3">
                <div className="font-bold">{g.name}</div>
                <div className="flex flex-wrap gap-2 mt-1">
                  {g.options.map((o) => {
                    const on = (picked[g.id] || []).includes(o.id);
                    return (
                      <button
                        key={o.id}
                        className={`btn ${on ? 'btn-primary' : ''}`}
                        onClick={() => {
                          const cur = picked[g.id] || [];
                          const next = g.selectionType === 'SINGLE' ? [o.id] : on ? cur.filter((id) => id !== o.id) : [...cur, o.id].slice(0, g.maxSelect);
                          setPicked({ ...picked, [g.id]: next });
                        }}
                      >
                        {o.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            <div className="flex gap-2 mt-5">
              <button className="btn" onClick={() => setPicker(null)}>Huỷ</button>
              <button className="btn btn-primary" onClick={addConfigured}>Thêm vào giỏ</button>
            </div>
          </div>
        </div>
      )}

      {comboOpen && (
        <div className="fixed inset-0 bg-black/40 grid place-items-center p-4">
          <div className="card p-6 w-full max-w-lg">
            <h3 className="text-2xl font-extrabold">Chọn combo</h3>
            <div className="grid gap-2 mt-4">
              {combos.map((c) => (
                <button
                  key={c.id}
                  className="btn justify-between"
                  onClick={() => {
                    setComboPicks([...comboPicks, { key: crypto.randomUUID(), comboId: c.id, name: c.name, price: Number(c.price) }]);
                    setComboOpen(false);
                  }}
                >
                  <span className="text-left">
                    {c.name}
                    <span className="block text-xs muted">{c.items.map((i) => `${i.qty > 1 ? `${i.qty}× ` : ''}${i.menuItem.name}`).join(' + ')}</span>
                  </span>
                  <b>{vnd(Number(c.price))}</b>
                </button>
              ))}
            </div>
            <button className="btn mt-4" onClick={() => setComboOpen(false)}>Đóng</button>
          </div>
        </div>
      )}

      {payOpen && (
        <div className="fixed inset-0 bg-black/40 grid place-items-center p-4">
          <div className="card p-6 w-full max-w-lg">
            <h3 className="text-2xl font-extrabold">Thanh toán {vnd(payable)}</h3>
            <label className="block mt-3 font-bold">Tiền mặt khách đưa</label>
            <input className="input mt-1" type="number" value={cashTendered} onChange={(e) => setCashTendered(Number(e.target.value))} />
            <label className="block mt-3 font-bold">Chuyển khoản / VietQR</label>
            <input className="input mt-1" type="number" value={qrAmount} onChange={(e) => setQrAmount(Number(e.target.value))} />
            {qrAmount > 0 && <p className="mt-2 font-bold">Mã VietQR: FNBOSAI {vnd(qrAmount)} — thu ngân xác nhận thủ công</p>}
            <p className="mt-2 font-extrabold">Tiền thừa: {vnd(change)}</p>
            <div className="flex gap-2 mt-4">
              <button className="btn" onClick={() => setPayOpen(false)}>Huỷ</button>
              <button className="btn btn-primary" disabled={paying} onClick={() => checkout(!online).catch((e) => { setPaying(false); setMsg(e.message); })}>{paying ? 'Đang gửi...' : 'Xác nhận'}</button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
