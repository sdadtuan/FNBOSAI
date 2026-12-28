'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api, vnd } from '@/lib/api';
import { compactVnd, pctText } from '@/lib/period';

type Branch = { id: string; name: string; status: string };
type Dashboard = {
  date: string;
  features: Record<string, boolean>;
  today: { revenue: number; bills: number; aov: number; discount: number; vsYesterdayPct: number | null };
  series: { date: string; revenue: number; bills: number }[];
  kpi: {
    target: number | null;
    actual: number;
    pct: number | null;
    forecast: number;
    forecastPct: number | null;
    status: string;
    alerts: { branchName: string; message: string }[];
  } | null;
  pnl: { foodCostPct: number; laborCostPct: number | null; provisionalProfit: number; netSales: number; laborProvisional: boolean } | null;
  labor: { laborCostPct: number; targetPct: number; overTarget: boolean; provisional: boolean } | null;
  lowStock: { count: number; items: { name: string; warehouse: string; qty: number }[] } | null;
  topItems: { itemName: string; qty: number; revenue: number }[];
  methodology: string;
};

const KPI_STATUS: Record<string, string> = {
  ACHIEVED: 'Đã đạt',
  ON_TRACK: 'Đúng tiến độ',
  BEHIND: 'Chậm tiến độ',
  NO_TARGET: 'Chưa đặt chỉ tiêu',
};

export default function DashboardPage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState('');
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<Branch[]>('/branches').then((rows) => setBranches(rows.filter((b) => b.status === 'ACTIVE'))).catch(() => undefined);
  }, []);

  useEffect(() => {
    setError('');
    api<Dashboard>(`/business/dashboard${branchId ? `?branchId=${branchId}` : ''}`)
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Không tải được tổng quan'));
  }, [branchId]);

  const maxDay = Math.max(1, ...(data?.series.map((s) => s.revenue) ?? [1]));
  const alerts = [
    ...(data?.kpi?.alerts.map((a) => ({ title: 'KPI chậm tiến độ', text: a.message, g: 'var(--g-profit)' })) ?? []),
    ...(data?.labor?.overTarget
      ? [{ title: 'Chi phí nhân sự vượt mục tiêu', text: `Labor cost ${pctText(data.labor.laborCostPct)} > mục tiêu ${pctText(data.labor.targetPct)}`, g: 'var(--g-labor)' }]
      : []),
    ...(data?.lowStock?.items.map((s) => ({ title: `Tồn thấp: ${s.name}`, text: `${s.warehouse} · còn ${s.qty}`, g: 'var(--g-food)' })) ?? []),
  ];

  return (
    <AdminShell title="Tổng quan chủ quán">
      <div className="flex flex-wrap gap-2 items-center mb-4">
        <select className="input max-w-xs" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
          <option value="">Toàn chuỗi</option>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        {data && <span className="chip"><span className="live" />Ngày kinh doanh {data.date}</span>}
      </div>
      {error && <div className="badge b-danger mb-3">{error}</div>}
      {data && (
        <>
          <section className="bento">
            <article className="tile t-rev">
              <div className="tile-top">
                <span className="tile-label"><span className="tile-ico">₫</span>Doanh thu hôm nay</span>
                {data.today.vsYesterdayPct != null && (
                  <span className={`pill-w ${data.today.vsYesterdayPct < 0 ? 'bad' : ''}`}>
                    {data.today.vsYesterdayPct >= 0 ? '▲' : '▼'} {pctText(Math.abs(data.today.vsYesterdayPct))} so với hôm qua
                  </span>
                )}
              </div>
              <div className="big">{compactVnd(data.today.revenue)}<small>đ</small></div>
              <div className="tile-sub">{data.today.bills} bill · AOV {vnd(data.today.aov)} · giảm giá {vnd(data.today.discount)}</div>
              <div className="mini-bars" title="7 ngày gần nhất">
                {data.series.map((s, i) => (
                  <i key={s.date} className={i === data.series.length - 1 ? 'hot' : ''} style={{ height: `${Math.max(4, (s.revenue / maxDay) * 100)}%` }} title={`${s.date}: ${vnd(s.revenue)}`} />
                ))}
              </div>
            </article>

            <article className="tile t-profit">
              <div className="tile-top">
                <span className="tile-label"><span className="tile-ico">◎</span>KPI doanh thu tháng</span>
                {data.kpi && <span className={`pill-w ${data.kpi.status === 'BEHIND' ? 'bad' : ''}`}>{KPI_STATUS[data.kpi.status] ?? data.kpi.status}</span>}
              </div>
              {data.kpi ? (
                <>
                  <div className="big">{pctText(data.kpi.pct)}</div>
                  <div className="tile-sub">{compactVnd(data.kpi.actual)} / {data.kpi.target ? compactVnd(data.kpi.target) : '—'}</div>
                  <div className="bar-w"><i style={{ width: `${Math.min(100, data.kpi.pct ?? 0)}%` }} /></div>
                  <div className="tile-foot">Dự báo cuối tháng {compactVnd(data.kpi.forecast)} ({pctText(data.kpi.forecastPct)})</div>
                </>
              ) : (
                <div className="tile-sub mt-6">Module Kinh doanh & KPI chưa bật cho gói hiện tại.</div>
              )}
            </article>

            <article className="tile t-ai">
              <div className="tile-top"><span className="tile-label"><span className="tile-ico">★</span>Bán chạy hôm nay</span></div>
              <div className="stock-pills">
                {data.topItems.length ? data.topItems.map((t) => <span key={t.itemName}>{t.itemName} · {t.qty}</span>) : <span>Chưa có bill</span>}
              </div>
              <Link className="pill-glass mt-auto w-fit" href="/admin/menu-engineering">Menu Engineering →</Link>
            </article>

            <article className="tile t-food">
              <div className="tile-top"><span className="tile-label"><span className="tile-ico">%</span>Food cost tháng</span></div>
              <div className="mid">{data.pnl ? pctText(data.pnl.foodCostPct) : '—'}</div>
              <div className="tile-sub">{data.pnl ? `Lợi nhuận tạm tính ${compactVnd(data.pnl.provisionalProfit)}` : 'Cần module Tài chính & quyền xem giá vốn'}</div>
            </article>

            <article className="tile t-labor">
              <div className="tile-top"><span className="tile-label"><span className="tile-ico">☺</span>Labor cost tháng</span></div>
              <div className="mid">{data.labor ? pctText(data.labor.laborCostPct) : '—'}</div>
              <div className="tile-sub">
                {data.labor ? `Mục tiêu ${pctText(data.labor.targetPct)}${data.labor.provisional ? ' · tạm tính' : ''}` : 'Cần module Nhân sự'}
              </div>
            </article>

            <article className="tile t-stock">
              <div className="tile-top"><span className="tile-label"><span className="tile-ico">▦</span>Tồn kho thấp</span></div>
              <div className="mid">{data.lowStock ? data.lowStock.count : '—'}</div>
              <div className="tile-sub">{data.lowStock ? 'nguyên liệu dưới mức tối thiểu' : 'Cần module Kho'}</div>
            </article>

            <article className="tile t-orders">
              <div className="tile-top"><span className="tile-label"><span className="tile-ico">#</span>Bill hôm nay</span></div>
              <div className="mid">{data.today.bills}</div>
              <div className="tile-sub">AOV {vnd(data.today.aov)}</div>
            </article>
          </section>

          <section className="bento-mid">
            <div className="card p-6">
              <h3 className="font-extrabold text-lg">Doanh thu 7 ngày</h3>
              <table className="mt-3">
                <thead><tr><th>Ngày</th><th>Bill</th><th>Doanh thu</th></tr></thead>
                <tbody>
                  {data.series.map((s) => (
                    <tr key={s.date}><td>{s.date}</td><td>{s.bills}</td><td className="font-bold">{vnd(s.revenue)}</td></tr>
                  ))}
                </tbody>
              </table>
              <p className="text-xs mt-3 muted">{data.methodology}</p>
            </div>
            <div className="card alert-card">
              <div className="card-h"><h3>Cảnh báo</h3><span className="sub">{alerts.length} mục</span></div>
              <div className="alerts">
                {alerts.length ? alerts.map((a, i) => (
                  <div key={i} className="alert">
                    <span className="alert-ico" style={{ ['--g' as string]: a.g }}>!</span>
                    <div><b>{a.title}</b><p>{a.text}</p></div>
                  </div>
                )) : <div className="alert"><div><b>Mọi chỉ số đều ổn</b><p>Không có cảnh báo KPI, nhân sự hay tồn kho.</p></div></div>}
              </div>
            </div>
          </section>
        </>
      )}
    </AdminShell>
  );
}
