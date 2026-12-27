'use client';

import { FormEvent, useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api } from '@/lib/api';

type Branch = { id: string; name: string };
type Device = { id: string; name: string; isActive: boolean; createdAt: string };

export default function DevicesPage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState('');
  const [rows, setRows] = useState<Device[]>([]);
  const [name, setName] = useState('POS quầy');
  const [issued, setIssued] = useState<{ deviceId: string; deviceToken: string } | null>(null);
  const [error, setError] = useState('');

  async function load(nextBranch = branchId) {
    try {
      const br = branches.length ? branches : await api<Branch[]>('/branches');
      if (!branches.length) setBranches(br);
      const bid = nextBranch || br[0]?.id || '';
      setBranchId(bid);
      if (bid) setRows(await api<Device[]>(`/pos/devices?branchId=${bid}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được thiết bị');
    }
  }

  useEffect(() => { void load(); }, []);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      const created = await api<{ deviceId: string; deviceToken: string }>('/pos/devices', {
        method: 'POST',
        body: JSON.stringify({ branchId, name }),
      });
      setIssued(created);
      await load(branchId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không đăng ký được thiết bị');
    }
  }

  async function revoke(id: string) {
    await api(`/pos/devices/${id}/revoke`, { method: 'POST' });
    await load(branchId);
  }

  return (
    <AdminShell title="Thiết bị POS">
      <div className="grid lg:grid-cols-[1.4fr_.8fr] gap-5">
        <section className="card p-6">
          <select className="input mb-4 max-w-sm" value={branchId} onChange={(e) => void load(e.target.value)}>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <table>
            <thead><tr><th>Tên</th><th>Trạng thái</th><th></th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="font-extrabold">{r.name}</td>
                  <td><span className={`badge ${r.isActive ? 'b-ok' : 'b-neutral'}`}>{r.isActive ? 'Đang dùng' : 'Đã thu hồi'}</span></td>
                  <td>{r.isActive && <button className="btn btn-ghost" onClick={() => void revoke(r.id)}>Thu hồi</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <form onSubmit={onCreate} className="card p-6 flex flex-col gap-3">
          <h3 className="font-extrabold text-lg">Đăng ký thiết bị</h3>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
          {issued && (
            <div className="badge">
              Mã: {issued.deviceId}<br />Token: {issued.deviceToken}
            </div>
          )}
          {error && <div className="badge b-danger">{error}</div>}
          <button className="btn btn-primary">Đăng ký</button>
        </form>
      </div>
    </AdminShell>
  );
}
