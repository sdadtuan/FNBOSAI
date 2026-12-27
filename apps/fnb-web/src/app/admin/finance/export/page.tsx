'use client';

import { useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { downloadApi } from '@/lib/api';

export default function ExportPage() {
  const [type, setType] = useState('cashbook');
  const [from, setFrom] = useState('2026-12-01');
  const [to, setTo] = useState('2026-12-31');
  const [format, setFormat] = useState<'excel' | 'csv'>('excel');
  const [error, setError] = useState('');

  async function run() {
    setError('');
    try {
      await downloadApi(
        `/finance/export?type=${type}&from=${from}&to=${to}&format=${format}`,
        `${type}-${from}-${to}.${format === 'csv' ? 'csv' : 'xls'}`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không xuất được file');
    }
  }

  return (
    <AdminShell title="Xuất Excel">
      <section className="card p-6 max-w-xl flex flex-col gap-3">
        <select className="input" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="cashbook">Sổ thu–chi</option>
          <option value="pnl">P&L</option>
          <option value="inventory">Phiếu kho</option>
        </select>
        <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        <select className="input" value={format} onChange={(e) => setFormat(e.target.value as 'excel' | 'csv')}>
          <option value="excel">Excel</option>
          <option value="csv">CSV</option>
        </select>
        {error && <div className="badge b-danger">{error}</div>}
        <button className="btn btn-primary" onClick={() => void run()}>Tải file</button>
      </section>
    </AdminShell>
  );
}
