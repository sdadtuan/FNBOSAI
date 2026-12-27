'use client';

import { FormEvent, useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api } from '@/lib/api';

type Branch = { id: string; name: string };
type Printer = {
  id: string;
  name: string;
  type: string;
  connectionType: string;
  hostOrPath: string;
  port?: number | null;
  branch: Branch;
};

export default function PrintersPage() {
  const [rows, setRows] = useState<Printer[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    branchId: '',
    name: '',
    type: 'RECEIPT',
    connectionType: 'LAN',
    hostOrPath: '192.168.10.21',
    port: 9100,
  });

  async function load() {
    try {
      const [p, b] = await Promise.all([api<Printer[]>('/printers'), api<Branch[]>('/branches')]);
      setRows(p);
      setBranches(b);
      if (!form.branchId && b[0]) setForm((f) => ({ ...f, branchId: b[0].id }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được máy in');
    }
  }

  useEffect(() => { load(); }, []);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    try {
      await api('/printers', { method: 'POST', body: JSON.stringify(form) });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tạo được máy in');
    }
  }

  const typeLabel: Record<string, string> = { RECEIPT: 'Bill quầy', BAR: 'Phiếu bar', LABEL: 'Tem ly' };

  return (
    <AdminShell title="Máy in Quầy / Bar / Tem ly">
      {error && <div className="badge b-danger mb-4">{error}</div>}
      <div className="grid lg:grid-cols-[1.4fr_.8fr] gap-5">
        <section className="card p-6" style={{ background: 'var(--p-peach)', boxShadow: 'none' }}>
          <table>
            <thead><tr><th>Tên</th><th>Loại</th><th>Kết nối</th><th>Địa chỉ</th><th>Chi nhánh</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="font-extrabold">{r.name}</td>
                  <td>{typeLabel[r.type] || r.type}</td>
                  <td>{r.connectionType}</td>
                  <td>{r.hostOrPath}{r.port ? `:${r.port}` : ''}</td>
                  <td>{r.branch?.name}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <form onSubmit={onCreate} className="card p-6 flex flex-col gap-3">
          <h3 className="font-extrabold text-lg">Thêm máy in</h3>
          <select className="input" value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })}>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <input className="input" placeholder="Tên máy in" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <select className="input" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
            <option value="RECEIPT">Bill quầy</option>
            <option value="BAR">Phiếu bar</option>
            <option value="LABEL">Tem ly</option>
          </select>
          <select className="input" value={form.connectionType} onChange={(e) => setForm({ ...form, connectionType: e.target.value })}>
            <option value="LAN">LAN</option>
            <option value="USB">USB</option>
          </select>
          <input className="input" placeholder="Host hoặc đường dẫn" value={form.hostOrPath} onChange={(e) => setForm({ ...form, hostOrPath: e.target.value })} />
          <button className="btn btn-primary">Lưu máy in</button>
        </form>
      </div>
    </AdminShell>
  );
}
