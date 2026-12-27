'use client';

import { useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api } from '@/lib/api';

type Row = {
  id: string;
  action: string;
  entityType: string;
  createdAt: string;
  actor?: { fullName: string } | null;
  branch?: { name: string } | null;
};
type Page = { page: number; pageSize: number; total: number; rows: Row[] };
type Branch = { id: string; name: string };

export default function AuditPage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState('');
  const [action, setAction] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null>(null);
  const [error, setError] = useState('');

  async function load(nextPage = page) {
    try {
      const list = await api<Branch[]>('/branches');
      setBranches(list);
      const qs = new URLSearchParams({
        page: String(nextPage),
        pageSize: '20',
        ...(branchId ? { branchId } : {}),
        ...(action ? { action } : {}),
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
      });
      setData(await api<Page>(`/audit-logs?${qs}`));
      setPage(nextPage);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được audit');
    }
  }

  useEffect(() => { void load(1); }, []);

  return (
    <AdminShell title="Audit log">
      <div className="flex flex-wrap gap-2 mb-4">
        <select className="input max-w-xs" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
          <option value="">Tất cả chi nhánh</option>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <input className="input max-w-[180px]" placeholder="Hành động" value={action} onChange={(e) => setAction(e.target.value)} />
        <input className="input max-w-[160px]" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        <input className="input max-w-[160px]" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        <button className="btn btn-primary" onClick={() => load(1)}>Lọc</button>
      </div>
      {error && <div className="badge b-warn mb-3">{error}</div>}
      <section className="card p-5">
        {data?.rows.map((r) => (
          <div key={r.id} className="py-2 border-b" style={{ borderColor: 'var(--line)' }}>
            <b>{r.action}</b> · {r.entityType} · {r.actor?.fullName ?? 'hệ thống'} · {r.branch?.name ?? 'toàn tenant'} · {new Date(r.createdAt).toLocaleString('vi-VN')}
          </div>
        ))}
        <div className="flex gap-2 mt-4">
          <button className="btn" disabled={page <= 1} onClick={() => load(page - 1)}>Trước</button>
          <span>Trang {data?.page ?? 1} / {Math.max(1, Math.ceil((data?.total ?? 0) / 20))}</span>
          <button className="btn" onClick={() => load(page + 1)}>Sau</button>
        </div>
      </section>
    </AdminShell>
  );
}
