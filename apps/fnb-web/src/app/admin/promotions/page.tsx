'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { AdminShell, useSaas } from '@/components/AdminShell';
import { api, vnd } from '@/lib/api';
import { vnToday } from '@/lib/period';

type Branch = { id: string; name: string; status: string };
type MenuItem = { id: string; name: string; categoryId: string; variants: { id: string; name: string; price: number }[] };
type Category = { id: string; name: string };
type PromoType = 'PERCENT' | 'AMOUNT' | 'FIXED_PRICE' | 'BUY_X_GET_Y';
type Promotion = {
  id: string;
  code: string;
  name: string;
  type: PromoType;
  value: number;
  priority: number;
  exclusive: boolean;
  requiresVoucher: boolean;
  minSubtotal: number;
  buyQty: number | null;
  getQty: number | null;
  startAt: string;
  endAt: string;
  startTime: string | null;
  endTime: string | null;
  daysOfWeek: number[] | null;
  isActive: boolean;
  rules: { menuItemId: string | null; categoryId: string | null }[];
  _count: { vouchers: number };
};
type Voucher = { id: string; code: string; maxUses: number; usedCount: number; isActive: boolean; expiresAt: string | null; promotion: { code: string; name: string } };
type Combo = {
  id: string;
  code: string;
  name: string;
  price: number;
  isActive: boolean;
  items: { id: string; qty: number; menuItem: { id: string; name: string } }[];
};
type Tab = 'promo' | 'voucher' | 'combo';

const TYPE_LABELS: Record<PromoType, string> = {
  PERCENT: 'Giảm %',
  AMOUNT: 'Giảm tiền',
  FIXED_PRICE: 'Đồng giá',
  BUY_X_GET_Y: 'Mua X tặng Y',
};
const DAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

function describe(p: Promotion) {
  if (p.type === 'PERCENT') return `-${Number(p.value)}%`;
  if (p.type === 'AMOUNT') return `-${vnd(Number(p.value))}`;
  if (p.type === 'FIXED_PRICE') return `Đồng giá ${vnd(Number(p.value))}`;
  return `Mua ${p.buyQty} tặng ${p.getQty}`;
}

const emptyPromo = () => ({
  code: '',
  name: '',
  type: 'PERCENT' as PromoType,
  value: '10',
  priority: '0',
  exclusive: false,
  requiresVoucher: false,
  minSubtotal: '0',
  buyQty: '2',
  getQty: '1',
  startAt: vnToday(),
  endAt: vnToday(),
  startTime: '',
  endTime: '',
  days: [] as number[],
  scope: '' as string,
});

export default function PromotionsPage() {
  const saas = useSaas();
  const readOnly = !!saas?.readOnly;
  const [tab, setTab] = useState<Tab>('promo');
  const [promos, setPromos] = useState<Promotion[]>([]);
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [combos, setCombos] = useState<Combo[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [form, setForm] = useState(emptyPromo);
  const [issue, setIssue] = useState({ promotionId: '', quantity: '10', prefix: '', maxUses: '1' });
  const [issued, setIssued] = useState<string[]>([]);
  const [combo, setCombo] = useState({ code: '', name: '', price: '', itemIds: [] as string[], branchId: '' });
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const [p, v, c] = await Promise.all([
        api<Promotion[]>('/promotions'),
        api<Voucher[]>('/vouchers'),
        api<Combo[]>('/combos'),
      ]);
      setPromos(p);
      setVouchers(v);
      setCombos(c);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được khuyến mãi');
    }
  }, []);

  useEffect(() => {
    void load();
    api<MenuItem[]>('/menu-items').then(setItems).catch(() => undefined);
    api<Category[]>('/categories').then(setCategories).catch(() => undefined);
    api<Branch[]>('/branches').then((rows) => setBranches(rows.filter((b) => b.status === 'ACTIVE'))).catch(() => undefined);
  }, [load]);

  async function run(action: () => Promise<unknown>, success: string) {
    setError('');
    setOk('');
    try {
      await action();
      setOk(success);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Thao tác thất bại');
    }
  }

  function createPromo(e: FormEvent) {
    e.preventDefault();
    const [scopeKind, scopeId] = form.scope.split(':');
    const body = {
      code: form.code.toUpperCase(),
      name: form.name,
      type: form.type,
      value: form.type === 'BUY_X_GET_Y' ? 0 : Number(form.value),
      priority: Number(form.priority),
      exclusive: form.exclusive,
      requiresVoucher: form.requiresVoucher,
      minSubtotal: Number(form.minSubtotal) || 0,
      buyQty: form.type === 'BUY_X_GET_Y' ? Number(form.buyQty) : null,
      getQty: form.type === 'BUY_X_GET_Y' ? Number(form.getQty) : null,
      startAt: new Date(`${form.startAt}T00:00:00+07:00`).toISOString(),
      endAt: new Date(`${form.endAt}T23:59:59+07:00`).toISOString(),
      startTime: form.startTime || null,
      endTime: form.endTime || null,
      daysOfWeek: form.days.length ? form.days : null,
      rules: scopeId ? [scopeKind === 'item' ? { menuItemId: scopeId } : { categoryId: scopeId }] : [],
    };
    void run(async () => {
      await api('/promotions', { method: 'POST', body: JSON.stringify(body) });
      setForm(emptyPromo());
    }, 'Đã tạo chương trình khuyến mãi');
  }

  function issueVouchers(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      const rows = await api<Voucher[]>('/vouchers/issue', {
        method: 'POST',
        body: JSON.stringify({
          promotionId: issue.promotionId,
          quantity: Number(issue.quantity),
          prefix: issue.prefix.toUpperCase() || undefined,
          maxUses: Number(issue.maxUses),
        }),
      });
      setIssued(rows.map((r) => r.code));
    }, 'Đã phát hành voucher');
  }

  function createCombo(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      await api('/combos', {
        method: 'POST',
        body: JSON.stringify({
          code: combo.code.toUpperCase(),
          name: combo.name,
          price: Number(combo.price),
          branchIds: combo.branchId ? [combo.branchId] : null,
          items: combo.itemIds.map((menuItemId) => ({ menuItemId })),
        }),
      });
      setCombo({ code: '', name: '', price: '', itemIds: [], branchId: '' });
    }, 'Đã tạo combo');
  }

  const voucherPromos = promos.filter((p) => p.requiresVoucher);

  return (
    <AdminShell title="Khuyến mãi, voucher & combo">
      <div className="tabs">
        <button className={`btn ${tab === 'promo' ? 'btn-primary' : ''}`} onClick={() => setTab('promo')}>Chương trình KM</button>
        <button className={`btn ${tab === 'voucher' ? 'btn-primary' : ''}`} onClick={() => setTab('voucher')}>Voucher</button>
        <button className={`btn ${tab === 'combo' ? 'btn-primary' : ''}`} onClick={() => setTab('combo')}>Combo</button>
      </div>
      {error && <div className="badge b-danger mb-3">{error}</div>}
      {ok && <div className="badge b-ok mb-3">{ok}</div>}

      {tab === 'promo' && (
        <div className="grid xl:grid-cols-[1.5fr_.8fr] gap-5">
          <section className="card p-6">
            <p className="text-sm muted mb-3">
              Thứ tự áp: ưu tiên cao trước. CTKM <b>loại trừ</b> chỉ áp một mình và không cộng với giảm giá tay (BR-03).
              Giá áp dụng: giá khuyến mãi &gt; giá chi nhánh &gt; giá chuẩn (BR-04).
            </p>
            <table>
              <thead><tr><th>CTKM</th><th>Ưu đãi</th><th>Ưu tiên</th><th>Điều kiện</th><th>Thời gian</th><th>Trạng thái</th><th></th></tr></thead>
              <tbody>
                {promos.map((p) => (
                  <tr key={p.id}>
                    <td className="font-extrabold">{p.name}<div className="text-xs muted">{p.code}</div></td>
                    <td>{describe(p)}</td>
                    <td>{p.priority}</td>
                    <td className="text-xs">
                      {p.exclusive && <span className="badge b-warn mr-1">Loại trừ</span>}
                      {p.requiresVoucher && <span className="badge b-neutral mr-1">Cần voucher ({p._count.vouchers})</span>}
                      {Number(p.minSubtotal) > 0 && <div>Đơn từ {vnd(Number(p.minSubtotal))}</div>}
                      {p.startTime && <div>{p.startTime}–{p.endTime}</div>}
                      {p.daysOfWeek && <div>{p.daysOfWeek.map((d) => DAYS[d]).join(', ')}</div>}
                      {p.rules.length > 0 && <div>{p.rules.map((r) => items.find((i) => i.id === r.menuItemId)?.name ?? categories.find((c) => c.id === r.categoryId)?.name ?? '—').join(', ')}</div>}
                    </td>
                    <td className="text-xs">{new Date(p.startAt).toLocaleDateString('vi-VN')} → {new Date(p.endAt).toLocaleDateString('vi-VN')}</td>
                    <td><span className={`badge ${p.isActive ? 'b-ok' : 'b-neutral'}`}>{p.isActive ? 'Đang bật' : 'Tắt'}</span></td>
                    <td>
                      {!readOnly && (
                        <button className="btn btn-ghost" onClick={() => run(() => api(`/promotions/${p.id}`, { method: 'PATCH', body: JSON.stringify({ isActive: !p.isActive }) }), p.isActive ? 'Đã tắt CTKM' : 'Đã bật CTKM')}>
                          {p.isActive ? 'Tắt' : 'Bật'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {!promos.length && <tr><td className="muted">Chưa có chương trình</td></tr>}
              </tbody>
            </table>
          </section>
          {!readOnly && (
            <form onSubmit={createPromo} className="card p-6 flex flex-col gap-3">
              <h3 className="font-extrabold text-lg">Tạo CTKM</h3>
              <input className="input" placeholder="Mã (VD: HAPPY_HOUR)" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
              <input className="input" placeholder="Tên hiển thị" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              <select className="input" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as PromoType })}>
                {(Object.keys(TYPE_LABELS) as PromoType[]).map((t) => <option key={t} value={t}>{TYPE_LABELS[t]}</option>)}
              </select>
              {form.type === 'BUY_X_GET_Y' ? (
                <div className="grid grid-cols-2 gap-2">
                  <input className="input" type="number" min={1} placeholder="Mua" value={form.buyQty} onChange={(e) => setForm({ ...form, buyQty: e.target.value })} />
                  <input className="input" type="number" min={1} placeholder="Tặng" value={form.getQty} onChange={(e) => setForm({ ...form, getQty: e.target.value })} />
                </div>
              ) : (
                <input className="input" type="number" min={0} placeholder={form.type === 'PERCENT' ? '% giảm' : 'Số tiền'} value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} />
              )}
              <select className="input" value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })}>
                <option value="">Áp cho toàn bill</option>
                {categories.map((c) => <option key={c.id} value={`cat:${c.id}`}>Nhóm: {c.name}</option>)}
                {items.map((i) => <option key={i.id} value={`item:${i.id}`}>Món: {i.name}</option>)}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs font-bold">Từ ngày<input className="input mt-1" type="date" value={form.startAt} onChange={(e) => setForm({ ...form, startAt: e.target.value })} /></label>
                <label className="text-xs font-bold">Đến ngày<input className="input mt-1" type="date" value={form.endAt} onChange={(e) => setForm({ ...form, endAt: e.target.value })} /></label>
                <label className="text-xs font-bold">Từ giờ<input className="input mt-1" type="time" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} /></label>
                <label className="text-xs font-bold">Đến giờ<input className="input mt-1" type="time" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} /></label>
              </div>
              <div className="flex flex-wrap gap-1">
                {DAYS.map((d, i) => (
                  <button
                    type="button"
                    key={d}
                    className={`btn ${form.days.includes(i) ? 'btn-primary' : 'btn-ghost'}`}
                    style={{ padding: '6px 10px' }}
                    onClick={() => setForm({ ...form, days: form.days.includes(i) ? form.days.filter((x) => x !== i) : [...form.days, i] })}
                  >
                    {d}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs font-bold">Ưu tiên<input className="input mt-1" type="number" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} /></label>
                <label className="text-xs font-bold">Đơn tối thiểu<input className="input mt-1" type="number" min={0} value={form.minSubtotal} onChange={(e) => setForm({ ...form, minSubtotal: e.target.value })} /></label>
              </div>
              <label className="font-bold text-sm flex gap-2 items-center"><input type="checkbox" checked={form.exclusive} onChange={(e) => setForm({ ...form, exclusive: e.target.checked })} /> Loại trừ (không cộng dồn)</label>
              <label className="font-bold text-sm flex gap-2 items-center"><input type="checkbox" checked={form.requiresVoucher} onChange={(e) => setForm({ ...form, requiresVoucher: e.target.checked })} /> Chỉ áp khi nhập voucher</label>
              <button className="btn btn-primary" disabled={!form.code || !form.name}>Lưu CTKM</button>
            </form>
          )}
        </div>
      )}

      {tab === 'voucher' && (
        <div className="grid xl:grid-cols-[1.5fr_.8fr] gap-5">
          <section className="card p-6">
            <table>
              <thead><tr><th>Mã</th><th>CTKM</th><th>Đã dùng</th><th>Hết hạn</th><th>Trạng thái</th><th></th></tr></thead>
              <tbody>
                {vouchers.map((v) => (
                  <tr key={v.id}>
                    <td className="font-extrabold">{v.code}</td>
                    <td>{v.promotion.name}</td>
                    <td>{v.usedCount}/{v.maxUses}</td>
                    <td className="text-xs">{v.expiresAt ? new Date(v.expiresAt).toLocaleDateString('vi-VN') : '—'}</td>
                    <td><span className={`badge ${v.isActive && v.usedCount < v.maxUses ? 'b-ok' : 'b-neutral'}`}>{!v.isActive ? 'Đã khoá' : v.usedCount >= v.maxUses ? 'Hết lượt' : 'Dùng được'}</span></td>
                    <td>{v.isActive && !readOnly && <button className="btn btn-ghost" onClick={() => run(() => api(`/vouchers/${v.id}/deactivate`, { method: 'POST' }), 'Đã khoá voucher')}>Khoá</button>}</td>
                  </tr>
                ))}
                {!vouchers.length && <tr><td className="muted">Chưa có voucher</td></tr>}
              </tbody>
            </table>
          </section>
          {!readOnly && (
            <form onSubmit={issueVouchers} className="card p-6 flex flex-col gap-3">
              <h3 className="font-extrabold text-lg">Phát hành voucher</h3>
              <select className="input" value={issue.promotionId} onChange={(e) => setIssue({ ...issue, promotionId: e.target.value })}>
                <option value="">Chọn CTKM cần voucher</option>
                {voucherPromos.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.code})</option>)}
              </select>
              <input className="input" type="number" min={1} max={1000} placeholder="Số lượng" value={issue.quantity} onChange={(e) => setIssue({ ...issue, quantity: e.target.value })} />
              <input className="input" placeholder="Tiền tố (VD: TET)" value={issue.prefix} onChange={(e) => setIssue({ ...issue, prefix: e.target.value })} />
              <input className="input" type="number" min={1} placeholder="Số lần dùng mỗi mã" value={issue.maxUses} onChange={(e) => setIssue({ ...issue, maxUses: e.target.value })} />
              <button className="btn btn-primary" disabled={!issue.promotionId}>Phát hành</button>
              {issued.length > 0 && <textarea className="input" rows={5} readOnly value={issued.join('\n')} />}
            </form>
          )}
        </div>
      )}

      {tab === 'combo' && (
        <div className="grid xl:grid-cols-[1.5fr_.8fr] gap-5">
          <section className="card p-6">
            <table>
              <thead><tr><th>Combo</th><th>Giá</th><th>Gồm</th><th>Trạng thái</th><th></th></tr></thead>
              <tbody>
                {combos.map((c) => (
                  <tr key={c.id}>
                    <td className="font-extrabold">{c.name}<div className="text-xs muted">{c.code}</div></td>
                    <td className="font-bold">{vnd(Number(c.price))}</td>
                    <td className="text-xs">{c.items.map((i) => `${i.qty > 1 ? `${i.qty}× ` : ''}${i.menuItem.name}`).join(' + ')}</td>
                    <td><span className={`badge ${c.isActive ? 'b-ok' : 'b-neutral'}`}>{c.isActive ? 'Đang bán' : 'Tắt'}</span></td>
                    <td>{!readOnly && <button className="btn btn-ghost" onClick={() => run(() => api(`/combos/${c.id}`, { method: 'PATCH', body: JSON.stringify({ isActive: !c.isActive }) }), 'Đã cập nhật combo')}>{c.isActive ? 'Tắt' : 'Bật'}</button>}</td>
                  </tr>
                ))}
                {!combos.length && <tr><td className="muted">Chưa có combo</td></tr>}
              </tbody>
            </table>
          </section>
          {!readOnly && (
            <form onSubmit={createCombo} className="card p-6 flex flex-col gap-3">
              <h3 className="font-extrabold text-lg">Tạo combo</h3>
              <input className="input" placeholder="Mã combo" value={combo.code} onChange={(e) => setCombo({ ...combo, code: e.target.value })} />
              <input className="input" placeholder="Tên combo" value={combo.name} onChange={(e) => setCombo({ ...combo, name: e.target.value })} />
              <input className="input" type="number" min={0} placeholder="Giá combo" value={combo.price} onChange={(e) => setCombo({ ...combo, price: e.target.value })} />
              <select className="input" value={combo.branchId} onChange={(e) => setCombo({ ...combo, branchId: e.target.value })}>
                <option value="">Mọi chi nhánh</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
              <div className="max-h-56 overflow-y-auto flex flex-col gap-1">
                {items.map((i) => (
                  <label key={i.id} className="text-sm font-semibold flex gap-2 items-center">
                    <input
                      type="checkbox"
                      checked={combo.itemIds.includes(i.id)}
                      onChange={(e) => setCombo({ ...combo, itemIds: e.target.checked ? [...combo.itemIds, i.id] : combo.itemIds.filter((x) => x !== i.id) })}
                    />
                    {i.name}
                  </label>
                ))}
              </div>
              <button className="btn btn-primary" disabled={!combo.code || !combo.name || !combo.price || combo.itemIds.length < 2}>Lưu combo</button>
            </form>
          )}
        </div>
      )}
    </AdminShell>
  );
}
