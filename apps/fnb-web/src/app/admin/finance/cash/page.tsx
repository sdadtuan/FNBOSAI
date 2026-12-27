'use client';

import { FormEvent, useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api, vnd } from '@/lib/api';

type Branch = { id: string; name: string };
type Account = { id: string; branchId: string; type: string; name: string; balance: number };

export default function CashPage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [rows, setRows] = useState<Account[]>([]);
  const [branchId, setBranchId] = useState('');
  const [amount, setAmount] = useState(0);
  const [error, setError] = useState('');

  async function load() {
    try {
      const [br, accounts] = await Promise.all([api<Branch[]>('/branches'), api<Account[]>('/finance/cash-accounts')]);
      setBranches(br);
      setRows(accounts);
      setBranchId((id) => id || br[0]?.id || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được quỹ');
    }
  }

  useEffect(() => { void load(); }, []);

  async function deposit(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api('/finance/cash-accounts/deposit', { method: 'POST', body: JSON.stringify({ branchId, amount }) });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không nộp quỹ được');
    }
  }

  const nameOf = (id: string) => branches.find((b) => b.id === id)?.name ?? id;

  return (
    <AdminShell title="Quỹ & dòng tiền">
      {error && <div className="badge b-danger mb-3">{error}</div>}
      <div className="grid lg:grid-cols-[1.4fr_.8fr] gap-5">
        <section className="card p-6">
          <table>
            <thead><tr><th>Chi nhánh</th><th>Quỹ</th><th>Số dư</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{nameOf(r.branchId)}</td>
                  <td>{r.name}</td>
                  <td className="font-extrabold">{vnd(Number(r.balance))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <form onSubmit={deposit} className="card p-6 flex flex-col gap-3">
          <h3 className="font-extrabold text-lg">Nộp tiền mặt vào ngân hàng</h3>
          <select className="input" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <input className="input" type="number" value={amount} onChange={(e) => setAmount(Number(e.target.value))} />
          <button className="btn btn-primary">Nộp quỹ</button>
        </form>
      </div>
    </AdminShell>
  );
}
