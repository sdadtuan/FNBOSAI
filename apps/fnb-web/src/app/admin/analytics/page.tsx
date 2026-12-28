'use client';

import { useCallback, useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api, downloadApi, vnd } from '@/lib/api';
import { monthStart, pctText, vnToday } from '@/lib/period';

type Branch = { id: string; name: string; status: string };
type Bucket = { key: string; label: string; bills: number; revenue: number; aov: number };
type BillStructure = {
  bills: number;
  revenue: number;
  aov: number;
  itemsPerBill: number;
  toppingRatePct: number;
  attachRatePct: number;
  promotionBillRatePct: number;
  byBranch: Bucket[];
  byHour: Bucket[];
  byChannel: Bucket[];
};
type Staff = {
  tipNote: string;
  rows: { employeeId: string; fullName: string; roleCode: string | null; bills: number; revenue: number; aov: number; voids: number; voidRatePct: number; manualDiscount: number }[];
};
type PromoEff = {
  methodology: string;
  promotions: {
    promotionId: string;
    code: string;
    name: string;
    runFrom: string;
    runTo: string;
    usageBills: number;
    promotionCost: number;
    promotionRevenue: number;
    during: { revenuePerDay: number; aov: number; grossMarginPct: number | null };
    baseline: { revenuePerDay: number; aov: number; grossMarginPct: number | null };
    upliftRevenuePct: number | null;
  }[];
};
type Tab = 'bill' | 'staff' | 'promo';

function BucketTable({ title, rows }: { title: string; rows: Bucket[] }) {
  const max = Math.max(1, ...rows.map((r) => r.revenue));
  return (
    <section className="card p-6">
      <h3 className="font-extrabold text-lg mb-2">{title}</h3>
      <table>
        <thead><tr><th></th><th>Bill</th><th>Doanh thu</th><th>AOV</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td className="font-bold" style={{ minWidth: 140 }}>{r.label}<div className="bar mt-1"><i style={{ width: `${(r.revenue / max) * 100}%` }} /></div></td>
              <td>{r.bills}</td>
              <td>{vnd(r.revenue)}</td>
              <td className="font-bold">{vnd(r.aov)}</td>
            </tr>
          ))}
          {!rows.length && <tr><td className="muted">Chưa có dữ liệu</td></tr>}
        </tbody>
      </table>
    </section>
  );
}

export default function AnalyticsPage() {
  const today = vnToday();
  const [tab, setTab] = useState<Tab>('bill');
  const [from, setFrom] = useState(monthStart(today));
  const [to, setTo] = useState(today);
  const [branchId, setBranchId] = useState('');
  const [branches, setBranches] = useState<Branch[]>([]);
  const [bill, setBill] = useState<BillStructure | null>(null);
  const [staff, setStaff] = useState<Staff | null>(null);
  const [promo, setPromo] = useState<PromoEff | null>(null);
  const [error, setError] = useState('');
  const qs = `from=${from}&to=${to}${branchId ? `&branchId=${branchId}` : ''}`;

  const load = useCallback(async () => {
    setError('');
    try {
      if (tab === 'bill') setBill(await api<BillStructure>(`/business/bill-structure?${qs}`));
      if (tab === 'staff') setStaff(await api<Staff>(`/business/staff-performance?${qs}`));
      if (tab === 'promo') setPromo(await api<PromoEff>(`/business/promotion-effectiveness?${qs}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được báo cáo');
    }
  }, [tab, qs]);

  useEffect(() => {
    api<Branch[]>('/branches').then((rows) => setBranches(rows.filter((b) => b.status === 'ACTIVE'))).catch(() => undefined);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const exportType = tab === 'bill' ? 'bill-structure' : tab === 'staff' ? 'staff' : 'promotions';

  return (
    <AdminShell title="Phân tích kinh doanh">
      <div className="tabs">
        <button className={`btn ${tab === 'bill' ? 'btn-primary' : ''}`} onClick={() => setTab('bill')}>AOV & cơ cấu bill</button>
        <button className={`btn ${tab === 'staff' ? 'btn-primary' : ''}`} onClick={() => setTab('staff')}>Hiệu suất nhân viên</button>
        <button className={`btn ${tab === 'promo' ? 'btn-primary' : ''}`} onClick={() => setTab('promo')}>Hiệu quả CTKM</button>
      </div>
      <div className="flex flex-wrap gap-2 items-center mb-4">
        <input className="input max-w-[170px]" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        <input className="input max-w-[170px]" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        <select className="input max-w-xs" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
          <option value="">Toàn chuỗi</option>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <button className="btn" onClick={() => downloadApi(`/business/export?type=${exportType}&format=xlsx&${qs}`, `${exportType}-${from}-${to}.xlsx`).catch((e) => setError(e.message))}>Xuất Excel</button>
      </div>
      {error && <div className="badge b-danger mb-3">{error}</div>}

      {tab === 'bill' && bill && (
        <>
          <section className="bento">
            <article className="tile t-rev"><span className="tile-label">AOV</span><div className="big">{vnd(bill.aov)}</div><div className="tile-sub">{bill.bills} bill · {vnd(bill.revenue)}</div></article>
            <article className="tile t-food"><span className="tile-label">Tỷ lệ topping</span><div className="mid">{pctText(bill.toppingRatePct)}</div><div className="tile-sub">bill có ít nhất 1 topping</div></article>
            <article className="tile t-labor"><span className="tile-label">Attach rate</span><div className="mid">{pctText(bill.attachRatePct)}</div><div className="tile-sub">bill từ 2 món · {bill.itemsPerBill} món/bill</div></article>
            <article className="tile t-orders t-span-12" style={{ minHeight: 120 }}><span className="tile-label">Bill có khuyến mãi</span><div className="mid">{pctText(bill.promotionBillRatePct)}</div></article>
          </section>
          <div className="grid xl:grid-cols-3 gap-5">
            <BucketTable title="Theo chi nhánh" rows={bill.byBranch} />
            <BucketTable title="Theo khung giờ" rows={bill.byHour} />
            <BucketTable title="Theo kênh" rows={bill.byChannel} />
          </div>
        </>
      )}

      {tab === 'staff' && staff && (
        <section className="card p-6">
          <table>
            <thead><tr><th>Nhân viên</th><th>Bill</th><th>Doanh thu</th><th>AOV</th><th>Huỷ</th><th>Tỷ lệ huỷ</th><th>Giảm giá tay</th><th>Tip</th></tr></thead>
            <tbody>
              {staff.rows.map((r) => (
                <tr key={r.employeeId}>
                  <td className="font-extrabold">{r.fullName}<div className="text-xs muted">{r.roleCode}</div></td>
                  <td>{r.bills}</td>
                  <td>{vnd(r.revenue)}</td>
                  <td>{vnd(r.aov)}</td>
                  <td>{r.voids}</td>
                  <td><span className={`badge ${r.voidRatePct > 5 ? 'b-danger' : 'b-neutral'}`}>{pctText(r.voidRatePct)}</span></td>
                  <td>{vnd(r.manualDiscount)}</td>
                  <td className="muted">—</td>
                </tr>
              ))}
              {!staff.rows.length && <tr><td className="muted">Chưa có dữ liệu</td></tr>}
            </tbody>
          </table>
          <p className="text-xs muted mt-3">{staff.tipNote}</p>
        </section>
      )}

      {tab === 'promo' && promo && (
        <section className="card p-6">
          <table>
            <thead><tr><th>CTKM</th><th>Thời gian chạy</th><th>Bill dùng</th><th>Chi phí KM</th><th>DT/ngày (chạy vs nền)</th><th>AOV (chạy vs nền)</th><th>Tăng trưởng DT</th></tr></thead>
            <tbody>
              {promo.promotions.map((p) => (
                <tr key={p.promotionId}>
                  <td className="font-extrabold">{p.name}<div className="text-xs muted">{p.code}</div></td>
                  <td>{p.runFrom} → {p.runTo}</td>
                  <td>{p.usageBills}</td>
                  <td>{vnd(p.promotionCost)}</td>
                  <td>{vnd(p.during.revenuePerDay)} <span className="muted">/ {vnd(p.baseline.revenuePerDay)}</span></td>
                  <td>{vnd(p.during.aov)} <span className="muted">/ {vnd(p.baseline.aov)}</span></td>
                  <td><span className={`badge ${(p.upliftRevenuePct ?? 0) >= 0 ? 'b-ok' : 'b-danger'}`}>{pctText(p.upliftRevenuePct)}</span></td>
                </tr>
              ))}
              {!promo.promotions.length && <tr><td className="muted">Không có CTKM chạy trong kỳ</td></tr>}
            </tbody>
          </table>
          <p className="text-xs muted mt-3">{promo.methodology}</p>
        </section>
      )}
    </AdminShell>
  );
}
