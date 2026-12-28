'use client';

import { useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api, getToken, getUser, vnd } from '@/lib/api';

type Branch = { id: string; name: string };
type Dashboard = {
  revenueHour: { current: { revenue: number; bills: number; vat: number; discount: number; refunds: number }; groups: { key: string; revenue: number }[]; methodology: string };
  revenueDay: { groups: { key: string; revenue: number; bills: number }[]; previous: { revenue: number } };
  topItems: { itemName: string; qty: number; revenue: number; foodCostPct: number | null; missingCost?: boolean }[];
  foodCostPct: number | null;
  inventory: { rows: { warehouse: string; ingredient: string; opening: number; inbound: number; outbound: number; waste: number; closing: number; matched: boolean }[] } | null;
  cash: { shifts: { shiftId: string; branch: string; openingCash: number; cashSales: number; vietqr: number; expectedCash: number; countedCash: number | null; difference: number | null }[] } | null;
};

function today() {
  return new Date().toISOString().slice(0, 10);
}

export default function ReportsPage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState('');
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState('');

  async function load() {
    try {
      const list = await api<Branch[]>('/branches');
      setBranches(list);
      const bid = branchId || list[0]?.id || '';
      setBranchId(bid);
      const qs = new URLSearchParams({ from, to, ...(bid ? { branchId: bid } : {}) });
      setData(await api<Dashboard>(`/reports/dashboard?${qs}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được báo cáo');
    }
  }

  useEffect(() => {
    if (getUser()?.roleCode === 'CASHIER') {
      setError('Thu ngân chỉ xem thông tin ca của mình trên POS.');
      return;
    }
    void load();
  }, []);

  async function download(type: string, format: 'csv' | 'excel') {
    const token = getToken();
    const qs = new URLSearchParams({ type, format, from, to, ...(branchId ? { branchId } : {}) });
    const res = await fetch(`/api/reports/export?${qs}`, { headers: { Authorization: `Bearer ${token}` } });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${type}.${format === 'excel' ? 'xls' : 'csv'}`;
    a.click();
  }

  const maxHour = Math.max(1, ...(data?.revenueHour.groups.map((g) => g.revenue) ?? [1]));
  const maxDay = Math.max(1, ...(data?.revenueDay.groups.map((g) => g.revenue) ?? [1]));
  const canSeeCost = getUser()?.roleCode !== 'CASHIER';

  return (
    <AdminShell title="Báo cáo Đợt 1">
      <div className="flex flex-wrap gap-2 mb-4">
        <select className="input max-w-xs" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <input className="input max-w-[160px]" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        <input className="input max-w-[160px]" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        <button className="btn btn-primary" onClick={() => load()}>Xem báo cáo</button>
        <button className="btn" onClick={() => download('revenue', 'csv')}>CSV doanh thu</button>
        {canSeeCost && <button className="btn" onClick={() => download('items', 'excel')}>Excel món</button>}
      </div>
      {error && <div className="badge b-warn mb-3">{error}</div>}
      {data && (
        <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
          <section className="card p-5" style={{ background: 'linear-gradient(135deg,#00C896,#0EA5E9)', color: '#fff' }}>
            <div className="text-sm font-bold">Doanh thu kỳ này</div>
            <div className="text-3xl font-extrabold mt-2">{vnd(data.revenueHour.current.revenue)}</div>
            <div className="mt-2">{data.revenueHour.current.bills} bill · VAT {vnd(data.revenueHour.current.vat)}</div>
          </section>
          <section className="card p-5" style={{ background: 'linear-gradient(135deg,#7C3AED,#C026D3)', color: '#fff' }}>
            <div className="text-sm font-bold">Kỳ trước</div>
            <div className="text-3xl font-extrabold mt-2">{vnd(data.revenueDay.previous.revenue)}</div>
          </section>
          <section className="card p-5" style={{ background: 'linear-gradient(135deg,#FF6B4A,#FFB800)', color: '#fff' }}>
            <div className="text-sm font-bold">Food Cost %</div>
            <div className="text-3xl font-extrabold mt-2">{!canSeeCost ? 'Ẩn theo quyền' : data.foodCostPct == null ? 'Thiếu giá vốn' : `${data.foodCostPct.toFixed(1)}%`}</div>
          </section>
          <section className="card p-5">
            <h2 className="font-extrabold mb-3">Doanh thu theo giờ</h2>
            {data.revenueHour.groups.map((g) => (
              <div key={g.key} className="mb-2">
                <div className="text-xs font-bold">{g.key}</div>
                <div className="h-3 rounded-full" style={{ width: `${(g.revenue / maxHour) * 100}%`, background: '#0EA5E9' }} />
              </div>
            ))}
          </section>
          <section className="card p-5">
            <h2 className="font-extrabold mb-3">Doanh thu theo ngày</h2>
            {data.revenueDay.groups.map((g) => (
              <div key={g.key} className="mb-2">
                <div className="text-xs font-bold">{g.key} · {g.bills} bill</div>
                <div className="h-3 rounded-full" style={{ width: `${(g.revenue / maxDay) * 100}%`, background: '#16A34A' }} />
              </div>
            ))}
          </section>
          <section className="card p-5">
            <h2 className="font-extrabold mb-3">Top món</h2>
            {data.topItems.map((i) => (
              <div key={i.itemName} className="py-1">{i.itemName}: {i.qty} · {vnd(i.revenue)} {!canSeeCost ? '' : i.foodCostPct != null ? `· FC ${i.foodCostPct.toFixed(1)}%` : '· thiếu giá vốn'}</div>
            ))}
          </section>
          {data.inventory && (
            <section className="card p-5">
              <h2 className="font-extrabold mb-3">Nhập–Xuất–Tồn</h2>
              {data.inventory.rows.slice(0, 8).map((r) => (
                <div key={`${r.warehouse}-${r.ingredient}`} className="py-1 text-sm">
                  {r.warehouse} · {r.ingredient}: {r.opening} +{r.inbound} −{r.outbound} = {r.closing} {r.matched ? '✓' : 'lệch'}
                </div>
              ))}
            </section>
          )}
          {data.cash !== null && (
            <section className="card p-5">
              <h2 className="font-extrabold mb-3">Đối soát quỹ</h2>
              {data.cash.shifts.map((s) => (
                <div key={s.shiftId} className="py-1 text-sm">
                  {s.branch}: đầu {vnd(s.openingCash)} · TM {vnd(s.cashSales)} · QR {vnd(s.vietqr)} · dự kiến {vnd(s.expectedCash)}
                  {s.difference != null ? ` · lệch ${vnd(s.difference)}` : ''}
                </div>
              ))}
            </section>
          )}
          <section className="card p-5" style={{ gridColumn: '1 / -1' }}>
            <h2 className="font-extrabold mb-2">Cách tính doanh thu</h2>
            <p>{data.revenueHour.methodology}</p>
          </section>
        </div>
      )}
    </AdminShell>
  );
}
