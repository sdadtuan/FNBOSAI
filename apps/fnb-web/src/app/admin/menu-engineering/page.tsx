'use client';

import { useCallback, useEffect, useState } from 'react';
import { AdminShell, useSaas } from '@/components/AdminShell';
import { api, downloadApi, getUser, vnd } from '@/lib/api';
import { monthStart, vnToday } from '@/lib/period';

type Branch = { id: string; name: string; status: string };
type Quadrant = 'STAR' | 'PLOWHORSE' | 'PUZZLE' | 'DOG';
type MeItem = {
  menuItemId: string;
  itemName: string;
  qty: number;
  revenue: number;
  cost: number;
  unitMargin: number;
  quadrant: Quadrant;
  quadrantLabel: string;
  suggestion: string;
  missingCost: boolean;
};
type MeReport = {
  from: string;
  to: string;
  methodology: string;
  avgQty: number;
  avgMargin: number;
  counts: Record<Quadrant, number>;
  missingCostItems: string[];
  items: MeItem[];
};

const QUADRANTS: { key: Quadrant; title: string; hint: string }[] = [
  { key: 'STAR', title: 'Ngôi sao', hint: 'Bán chạy · lãi cao' },
  { key: 'PLOWHORSE', title: 'Bò sữa', hint: 'Bán chạy · lãi thấp' },
  { key: 'PUZZLE', title: 'Dấu hỏi', hint: 'Bán ít · lãi cao' },
  { key: 'DOG', title: 'Nên bỏ', hint: 'Bán ít · lãi thấp' },
];

export default function MenuEngineeringPage() {
  const today = vnToday();
  const [from, setFrom] = useState(monthStart(today));
  const [to, setTo] = useState(today);
  const [branchId, setBranchId] = useState('');
  const [branches, setBranches] = useState<Branch[]>([]);
  const [data, setData] = useState<MeReport | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const saas = useSaas();
  const canSnapshot = ['OWNER', 'CHAIN_MANAGER'].includes(getUser()?.roleCode ?? '') && !saas?.readOnly;
  const qs = `from=${from}&to=${to}${branchId ? `&branchId=${branchId}` : ''}`;

  async function snapshot() {
    setError('');
    setNotice('');
    try {
      const saved = await api<MeReport>(`/business/menu-engineering/snapshot?${qs}`, { method: 'POST' });
      setData(saved);
      setNotice(`Đã lưu kết quả kỳ ${saved.from} → ${saved.to}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không lưu được kết quả');
    }
  }

  const load = useCallback(async () => {
    setError('');
    try {
      setData(await api<MeReport>(`/business/menu-engineering?${qs}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được Menu Engineering');
    }
  }, [qs]);

  useEffect(() => {
    api<Branch[]>('/branches').then((rows) => setBranches(rows.filter((b) => b.status === 'ACTIVE'))).catch(() => undefined);
  }, []);
  useEffect(() => { void load(); }, [load]);

  return (
    <AdminShell title="Menu Engineering">
      <div className="flex flex-wrap gap-2 items-center mb-4">
        <input className="input max-w-[170px]" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        <input className="input max-w-[170px]" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        <select className="input max-w-xs" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
          <option value="">Toàn chuỗi</option>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <button className="btn" onClick={() => downloadApi(`/business/export?type=menu-engineering&format=xlsx&${qs}`, `menu-engineering-${from}-${to}.xlsx`).catch((e) => setError(e.message))}>Xuất Excel</button>
        {canSnapshot && <button className="btn" onClick={() => void snapshot()}>Lưu kết quả kỳ</button>}
      </div>
      {error && <div className="badge b-danger mb-3">{error}</div>}
      {notice && <div className="badge b-ok mb-3">{notice}</div>}
      {data && (
        <>
          <div className="flex flex-wrap gap-2 mb-4">
            <span className="chip">Ngưỡng sản lượng: {data.avgQty.toLocaleString('vi-VN')} ly/món</span>
            <span className="chip">Ngưỡng biên lãi: {vnd(data.avgMargin)}/ly</span>
            {data.missingCostItems.length > 0 && (
              <span className="badge b-warn">Thiếu giá vốn: {data.missingCostItems.join(', ')}</span>
            )}
          </div>
          <section className="me-grid mb-5">
            {QUADRANTS.map((q) => {
              const items = data.items.filter((i) => i.quadrant === q.key);
              return (
                <article key={q.key} className={`me-q q-${q.key}`}>
                  <h4>{q.title} · {data.counts[q.key]}</h4>
                  <p>{q.hint}. {items[0]?.suggestion ?? ''}</p>
                  <div className="chips">
                    {items.length ? items.map((i) => <span key={i.menuItemId}>{i.itemName} · {i.qty}</span>) : <span>Không có món</span>}
                  </div>
                </article>
              );
            })}
          </section>
          <section className="card p-6">
            <table>
              <thead><tr><th>Món</th><th>Sản lượng</th><th>Doanh thu</th><th>Giá vốn</th><th>Lãi/ly</th><th>Nhóm</th><th>Đề xuất</th></tr></thead>
              <tbody>
                {data.items.map((i) => (
                  <tr key={i.menuItemId}>
                    <td className="font-extrabold">{i.itemName}{i.missingCost && <span className="badge b-warn ml-2">thiếu BOM</span>}</td>
                    <td>{i.qty}</td>
                    <td>{vnd(i.revenue)}</td>
                    <td>{vnd(i.cost)}</td>
                    <td className="font-bold">{vnd(i.unitMargin)}</td>
                    <td><span className="badge b-neutral">{i.quadrantLabel}</span></td>
                    <td className="text-xs" style={{ maxWidth: 320 }}>{i.suggestion}</td>
                  </tr>
                ))}
                {!data.items.length && <tr><td className="muted">Chưa có bill trong kỳ</td></tr>}
              </tbody>
            </table>
            <p className="text-xs muted mt-3">{data.methodology}</p>
          </section>
        </>
      )}
    </AdminShell>
  );
}
