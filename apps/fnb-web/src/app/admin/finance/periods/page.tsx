'use client';

import { useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api, getUser } from '@/lib/api';

type Period = { id: string; period: string; status: string };

export default function PeriodsPage() {
  const [rows, setRows] = useState<Period[]>([]);
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [error, setError] = useState('');
  const user = typeof window !== 'undefined' ? getUser() : null;

  async function load() {
    try {
      setRows(await api<Period[]>('/finance/periods'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được kỳ kế toán');
    }
  }

  useEffect(() => { void load(); }, []);

  return (
    <AdminShell title="Khoá kỳ">
      {error && <div className="badge b-danger mb-3">{error}</div>}
      <section className="card p-6 max-w-xl">
        <div className="flex gap-2 mb-4">
          <input className="input" value={period} onChange={(e) => setPeriod(e.target.value)} />
          <button className="btn btn-primary" onClick={() => api('/finance/periods/lock', { method: 'POST', body: JSON.stringify({ period }) }).then(load).catch((err) => setError(err.message))}>Khoá kỳ</button>
          {user?.roleCode === 'OWNER' && (
            <button className="btn" onClick={() => api('/finance/periods/unlock', { method: 'POST', body: JSON.stringify({ period }) }).then(load).catch((err) => setError(err.message))}>Mở lại</button>
          )}
        </div>
        {rows.map((r) => (
          <div key={r.id} className="py-2 border-b" style={{ borderColor: 'var(--line)' }}>
            {r.period} · {r.status === 'CLOSED' ? 'Đã khoá' : 'Đang mở'}
          </div>
        ))}
      </section>
    </AdminShell>
  );
}
