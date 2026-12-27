'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api } from '@/lib/api';

type Tab = 'ingredients' | 'bom' | 'receipt' | 'count' | 'waste' | 'ledger' | 'stock' | 'expiry';
type Ingredient = {
  id: string;
  sku: string;
  name: string;
  baseUnit: string;
  minQty: number;
  units: { id: string; name: string; factorToBase: number }[];
};
type Recipe = {
  id: string;
  menuItemId?: string | null;
  variantId?: string | null;
  optionId?: string | null;
  version: number;
  wastePct: number;
  lines: { ingredientId: string; qtyBase: number; ingredient: { name: string } }[];
};
type Balance = {
  id: string;
  qtyBase: number;
  avgCost?: number;
  ingredientId: string;
  warehouseId: string;
  ingredient: { name: string; minQty: number; baseUnit: string };
  warehouse: { id: string; name: string; branchId: string };
};
type Warehouse = { id: string; name: string; branchId: string };
type LedgerRow = {
  id: string;
  qtyChange: number;
  qtyAfter: number;
  unitCost?: number;
  createdAt: string;
  ingredient: { name: string };
};
type MenuItem = { id: string; name: string; variants: { id: string; name: string }[] };
type Branch = { id: string; name: string };

const TABS: { id: Tab; label: string; color: string }[] = [
  { id: 'ingredients', label: 'Nguyên liệu & quy đổi', color: '#00C896' },
  { id: 'bom', label: 'Định mức BOM', color: '#7C3AED' },
  { id: 'receipt', label: 'Nhập kho', color: '#0EA5E9' },
  { id: 'count', label: 'Kiểm kê', color: '#FFB800' },
  { id: 'waste', label: 'Hao hụt', color: '#FF6B4A' },
  { id: 'ledger', label: 'Thẻ kho', color: '#2563EB' },
  { id: 'stock', label: 'Tồn kho & cảnh báo', color: '#FF3D7F' },
  { id: 'expiry', label: 'Hạn dùng & FIFO', color: '#EA580C' },
];

export default function InventoryPage() {
  const [tab, setTab] = useState<Tab>('ingredients');
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [balances, setBalances] = useState<Balance[]>([]);
  const [low, setLow] = useState<Balance[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [ingForm, setIngForm] = useState({ sku: '', name: '', baseUnit: 'ML', minQty: 0 });
  const [unitForm, setUnitForm] = useState({ ingredientId: '', name: 'Thùng', factorToBase: 1000 });
  const [bomForm, setBomForm] = useState({ menuItemId: '', variantId: '', ingredientId: '', qtyBase: 10, wastePct: 0 });
  const [receipt, setReceipt] = useState({ supplierName: '', docNo: '', ingredientId: '', qty: 1, unitName: 'Thùng', unitCost: 100000, lotNo: '', expiryDate: '', idempotencyKey: '' });
  const [countQty, setCountQty] = useState<Record<string, number>>({});
  const [pendingCountId, setPendingCountId] = useState('');
  const [waste, setWaste] = useState({ ingredientId: '', qtyBase: 1, reason: '' });
  const [expiring, setExpiring] = useState<{ id: string; qtyRemaining: number; expiryDate: string | null; ingredient: { name: string }; warehouse: { name: string } }[]>([]);
  const [costing, setCosting] = useState<'WEIGHTED_AVG' | 'FIFO'>('WEIGHTED_AVG');

  const branchBalances = useMemo(
    () => balances.filter((b) => !branchId || b.warehouse.branchId === branchId),
    [balances, branchId],
  );

  async function load() {
    try {
      const [ings, recs, bals, lows, whs, menu, br] = await Promise.all([
        api<Ingredient[]>('/inventory/ingredients'),
        api<Recipe[]>('/inventory/recipes'),
        api<Balance[]>('/inventory/balances'),
        api<Balance[]>('/inventory/low-stock'),
        api<Warehouse[]>('/inventory/warehouses'),
        api<MenuItem[]>('/menu-items'),
        api<Branch[]>('/branches'),
      ]);
      setIngredients(ings);
      setRecipes(recs);
      setBalances(bals);
      setLow(lows);
      setWarehouses(whs);
      setItems(menu);
      setBranches(br);
      const bid = branchId || br[0]?.id || '';
      setBranchId(bid);
      const wh = warehouseId || whs.find((w) => w.branchId === bid)?.id || whs[0]?.id || '';
      setWarehouseId(wh);
      if (wh) setLedger(await api<LedgerRow[]>(`/inventory/ledger?warehouseId=${wh}`));
      setExpiring(await api(`/inventory/expiring?days=30${bid ? `&branchId=${bid}` : ''}`));
      if (!unitForm.ingredientId && ings[0]) setUnitForm((f) => ({ ...f, ingredientId: ings[0].id }));
      if (!bomForm.menuItemId && menu[0]) {
        setBomForm((f) => ({ ...f, menuItemId: menu[0].id, variantId: menu[0].variants[0]?.id || '' }));
      }
      if (!receipt.ingredientId && ings[0]) setReceipt((f) => ({ ...f, ingredientId: ings[0].id }));
      if (!waste.ingredientId && ings[0]) setWaste((f) => ({ ...f, ingredientId: ings[0].id }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được dữ liệu kho');
    }
  }

  useEffect(() => { void load(); }, []);

  async function run(action: () => Promise<void>, success: string) {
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

  async function createIngredient(e: FormEvent) {
    e.preventDefault();
    await run(async () => {
      await api('/inventory/ingredients', { method: 'POST', body: JSON.stringify(ingForm) });
    }, 'Đã tạo nguyên liệu');
  }

  return (
    <AdminShell title="Kho & định mức BOM">
      <div className="flex flex-wrap gap-2 mb-5">
        {TABS.map((t) => (
          <button
            key={t.id}
            className="btn"
            style={tab === t.id ? { background: t.color, color: '#fff' } : undefined}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {error && <div className="badge b-warn mb-3">{error}</div>}
      {ok && <div className="badge mb-3">{ok}</div>}

      {tab === 'ingredients' && (
        <div className="grid gap-4" style={{ gridTemplateColumns: '1fr 1.2fr' }}>
          <form className="card p-5" onSubmit={createIngredient}>
            <h2 className="text-xl font-extrabold mb-3">Thêm nguyên liệu</h2>
            <input className="input mb-2" placeholder="SKU" value={ingForm.sku} onChange={(e) => setIngForm({ ...ingForm, sku: e.target.value })} />
            <input className="input mb-2" placeholder="Tên" value={ingForm.name} onChange={(e) => setIngForm({ ...ingForm, name: e.target.value })} />
            <select className="input mb-2" value={ingForm.baseUnit} onChange={(e) => setIngForm({ ...ingForm, baseUnit: e.target.value })}>
              <option value="ML">ml</option>
              <option value="G">g</option>
              <option value="PIECE">cái</option>
            </select>
            <input className="input mb-3" type="number" placeholder="Tồn tối thiểu" value={ingForm.minQty} onChange={(e) => setIngForm({ ...ingForm, minQty: Number(e.target.value) })} />
            <button className="btn btn-primary">Lưu nguyên liệu</button>
            <h3 className="font-extrabold mt-6 mb-2">Thêm đơn vị quy đổi</h3>
            <select className="input mb-2" value={unitForm.ingredientId} onChange={(e) => setUnitForm({ ...unitForm, ingredientId: e.target.value })}>
              {ingredients.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            </select>
            <select className="input mb-2" value={unitForm.name} onChange={(e) => setUnitForm({ ...unitForm, name: e.target.value })}>
              {['Hộp', 'Bịch', 'Chai', 'Thùng'].map((n) => <option key={n}>{n}</option>)}
            </select>
            <input className="input mb-3" type="number" value={unitForm.factorToBase} onChange={(e) => setUnitForm({ ...unitForm, factorToBase: Number(e.target.value) })} />
            <button type="button" className="btn" onClick={() => run(async () => {
              await api(`/inventory/ingredients/${unitForm.ingredientId}/units`, { method: 'POST', body: JSON.stringify({ name: unitForm.name, factorToBase: unitForm.factorToBase }) });
            }, 'Đã thêm quy đổi')}>Lưu quy đổi</button>
          </form>
          <section className="card p-5">
            {ingredients.map((i) => (
              <div key={i.id} className="py-3 border-b" style={{ borderColor: 'var(--line)' }}>
                <b>{i.name}</b> · {i.sku} · {i.baseUnit} · min {i.minQty}
                <div className="text-sm" style={{ color: 'var(--text-2)' }}>
                  {i.units.map((u) => `${u.name} = ${u.factorToBase}`).join(' · ') || 'Chưa có đơn vị nhập'}
                </div>
              </div>
            ))}
          </section>
        </div>
      )}

      {tab === 'bom' && (
        <div className="grid gap-4" style={{ gridTemplateColumns: '1fr 1.2fr' }}>
          <form className="card p-5" onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await api('/inventory/recipes', {
                method: 'POST',
                body: JSON.stringify({
                  menuItemId: bomForm.menuItemId,
                  variantId: bomForm.variantId,
                  wastePct: bomForm.wastePct,
                  lines: [{ ingredientId: bomForm.ingredientId || ingredients[0]?.id, qtyBase: bomForm.qtyBase }],
                }),
              });
            }, 'Đã lưu phiên bản BOM mới');
          }}>
            <h2 className="text-xl font-extrabold mb-3">BOM món + size</h2>
            <select className="input mb-2" value={bomForm.menuItemId} onChange={(e) => {
              const item = items.find((i) => i.id === e.target.value);
              setBomForm({ ...bomForm, menuItemId: e.target.value, variantId: item?.variants[0]?.id || '' });
            }}>
              {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            </select>
            <select className="input mb-2" value={bomForm.variantId} onChange={(e) => setBomForm({ ...bomForm, variantId: e.target.value })}>
              {items.find((i) => i.id === bomForm.menuItemId)?.variants.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
            <select className="input mb-2" value={bomForm.ingredientId} onChange={(e) => setBomForm({ ...bomForm, ingredientId: e.target.value })}>
              {ingredients.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            </select>
            <input className="input mb-2" type="number" value={bomForm.qtyBase} onChange={(e) => setBomForm({ ...bomForm, qtyBase: Number(e.target.value) })} />
            <input className="input mb-3" type="number" value={bomForm.wastePct} onChange={(e) => setBomForm({ ...bomForm, wastePct: Number(e.target.value) })} />
            <button className="btn btn-primary">Lưu BOM (phiên bản mới)</button>
          </form>
          <section className="card p-5">
            {recipes.map((r) => (
              <div key={r.id} className="py-3 border-b" style={{ borderColor: 'var(--line)' }}>
                <b>v{r.version}</b> · hao hụt {r.wastePct}% · {r.optionId ? 'Topping' : 'Món'}
                <div className="text-sm">{r.lines.map((l) => `${l.ingredient.name} ${l.qtyBase}`).join(', ')}</div>
              </div>
            ))}
          </section>
        </div>
      )}

      {tab === 'receipt' && (
        <form className="card p-5 max-w-xl" onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            const idempotencyKey = receipt.idempotencyKey || crypto.randomUUID();
            setReceipt((prev) => ({ ...prev, idempotencyKey }));
            await api('/inventory/receipts', {
              method: 'POST',
              body: JSON.stringify({
                branchId,
                supplierName: receipt.supplierName,
                docNo: receipt.docNo || undefined,
                idempotencyKey,
                lines: [{
                  ingredientId: receipt.ingredientId,
                  qty: receipt.qty,
                  unitName: receipt.unitName,
                  unitCost: receipt.unitCost,
                  lotNo: receipt.lotNo || undefined,
                  expiryDate: receipt.expiryDate || undefined,
                }],
              }),
            });
            setReceipt((prev) => ({ ...prev, idempotencyKey: '' }));
          }, 'Đã nhập kho và cập nhật giá bình quân');
        }}>
          <h2 className="text-xl font-extrabold mb-3">Nhập kho</h2>
          <select className="input mb-2" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <input className="input mb-2" placeholder="Nhà cung cấp" value={receipt.supplierName} onChange={(e) => setReceipt({ ...receipt, supplierName: e.target.value })} />
          <input className="input mb-2" placeholder="Số phiếu" value={receipt.docNo} onChange={(e) => setReceipt({ ...receipt, docNo: e.target.value })} />
          <select className="input mb-2" value={receipt.ingredientId} onChange={(e) => setReceipt({ ...receipt, ingredientId: e.target.value })}>
            {ingredients.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
          <input className="input mb-2" type="number" value={receipt.qty} onChange={(e) => setReceipt({ ...receipt, qty: Number(e.target.value) })} />
          <select className="input mb-2" value={receipt.unitName} onChange={(e) => setReceipt({ ...receipt, unitName: e.target.value })}>
            {['Hộp', 'Bịch', 'Chai', 'Thùng'].map((n) => <option key={n}>{n}</option>)}
          </select>
          <input className="input mb-2" type="number" placeholder="Đơn giá / đơn vị nhập" value={receipt.unitCost} onChange={(e) => setReceipt({ ...receipt, unitCost: Number(e.target.value) })} />
          <input className="input mb-2" placeholder="Lô" value={receipt.lotNo} onChange={(e) => setReceipt({ ...receipt, lotNo: e.target.value })} />
          <input className="input mb-3" type="date" value={receipt.expiryDate} onChange={(e) => setReceipt({ ...receipt, expiryDate: e.target.value })} />
          <button className="btn btn-primary">Ghi sổ nhập kho</button>
        </form>
      )}

      {tab === 'count' && (
        <section className="card p-5">
          <h2 className="text-xl font-extrabold mb-3">Kiểm kê tồn thực tế</h2>
          <select className="input mb-3 max-w-sm" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          {branchBalances.map((b) => (
            <div key={b.id} className="flex gap-3 items-center mb-2">
              <div className="flex-1">{b.ingredient.name} · sổ {b.qtyBase}</div>
              <input className="input max-w-[140px]" type="number" value={countQty[b.ingredientId] ?? b.qtyBase} onChange={(e) => setCountQty({ ...countQty, [b.ingredientId]: Number(e.target.value) })} />
            </div>
          ))}
          <button className="btn mt-3" onClick={() => run(async () => {
            const created = await api<{ id: string }>('/inventory/counts', {
              method: 'POST',
              body: JSON.stringify({
                branchId,
                lines: branchBalances.map((b) => ({ ingredientId: b.ingredientId, countedQty: countQty[b.ingredientId] ?? b.qtyBase })),
              }),
            });
            setPendingCountId(created.id);
          }, 'Đã tạo phiếu kiểm kê, chờ quản lý duyệt')}>Gửi kiểm kê</button>
          <button className="btn btn-primary mt-3 ml-2" disabled={!pendingCountId} onClick={() => run(async () => {
            await api(`/inventory/counts/${pendingCountId}/approve`, { method: 'POST' });
            setPendingCountId('');
          }, 'Đã duyệt kiểm kê và tạo phiếu điều chỉnh')}>Quản lý duyệt</button>
        </section>
      )}

      {tab === 'waste' && (
        <form className="card p-5 max-w-xl" onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await api('/inventory/waste', {
              method: 'POST',
              body: JSON.stringify({ branchId, reason: waste.reason, lines: [{ ingredientId: waste.ingredientId, qtyBase: waste.qtyBase }] }),
            });
          }, 'Đã ghi hao hụt');
        }}>
          <h2 className="text-xl font-extrabold mb-3">Hao hụt</h2>
          <select className="input mb-2" value={waste.ingredientId} onChange={(e) => setWaste({ ...waste, ingredientId: e.target.value })}>
            {ingredients.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
          <input className="input mb-2" type="number" value={waste.qtyBase} onChange={(e) => setWaste({ ...waste, qtyBase: Number(e.target.value) })} />
          <input className="input mb-3" placeholder="Lý do bắt buộc" value={waste.reason} onChange={(e) => setWaste({ ...waste, reason: e.target.value })} />
          <button className="btn btn-primary">Ghi hao hụt</button>
        </form>
      )}

      {tab === 'ledger' && (
        <section className="card p-5">
          <select className="input mb-3 max-w-sm" value={warehouseId} onChange={async (e) => {
            setWarehouseId(e.target.value);
            setLedger(await api<LedgerRow[]>(`/inventory/ledger?warehouseId=${e.target.value}`));
          }}>
            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
          {ledger.map((r) => (
            <div key={r.id} className="py-2 border-b" style={{ borderColor: 'var(--line)' }}>
              {r.ingredient.name}: {r.qtyChange} → dư {r.qtyAfter} {r.unitCost != null ? `· giá ${r.unitCost}` : ''}
            </div>
          ))}
        </section>
      )}

      {tab === 'stock' && (
        <div className="grid gap-4" style={{ gridTemplateColumns: '1.2fr 0.8fr' }}>
          <section className="card p-5">
            <h2 className="text-xl font-extrabold mb-3">Tồn kho</h2>
            {balances.map((b) => (
              <div key={b.id} className="py-2 border-b" style={{ borderColor: 'var(--line)' }}>
                {b.warehouse.name} · {b.ingredient.name}: <b>{b.qtyBase}</b> {b.ingredient.baseUnit}
                {b.avgCost != null ? ` · GV ${b.avgCost}` : ''}
              </div>
            ))}
          </section>
          <section className="card p-5">
            <h2 className="text-xl font-extrabold mb-3">Cảnh báo tồn thấp</h2>
            {low.length === 0 && <p>Không có nguyên liệu dưới ngưỡng.</p>}
            {low.map((b) => (
              <div key={b.id} className="badge b-warn mb-2">{b.ingredient.name} tại {b.warehouse.name}: {b.qtyBase}</div>
            ))}
          </section>
        </div>
      )}

      {tab === 'expiry' && (
        <div className="grid gap-4" style={{ gridTemplateColumns: '1.2fr 0.8fr' }}>
          <section className="card p-5">
            <h2 className="text-xl font-extrabold mb-3">Lô sắp hết hạn (30 ngày)</h2>
            {expiring.length === 0 && <p>Không có lô sắp hết hạn.</p>}
            {expiring.map((lot) => (
              <div key={lot.id} className="py-2 border-b" style={{ borderColor: 'var(--line)' }}>
                {lot.warehouse.name} · {lot.ingredient.name}: {lot.qtyRemaining} · HSD {lot.expiryDate?.slice(0, 10) ?? '—'}
              </div>
            ))}
          </section>
          <section className="card p-5">
            <h2 className="text-xl font-extrabold mb-3">Phương pháp giá vốn</h2>
            <p className="mb-3">Mặc định bình quân gia quyền. FIFO dùng giá lô khi xuất kho.</p>
            <select className="input mb-3" value={costing} onChange={(e) => setCosting(e.target.value as 'WEIGHTED_AVG' | 'FIFO')}>
              <option value="WEIGHTED_AVG">Bình quân gia quyền</option>
              <option value="FIFO">FIFO</option>
            </select>
            <button className="btn btn-primary" onClick={() => run(async () => {
              await api('/inventory/costing-method', { method: 'PATCH', body: JSON.stringify({ method: costing }) });
            }, 'Đã cập nhật phương pháp giá vốn')}>Lưu phương pháp</button>
          </section>
        </div>
      )}
    </AdminShell>
  );
}
