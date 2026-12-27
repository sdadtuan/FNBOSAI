'use client';

import { FormEvent, useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api, vnd } from '@/lib/api';

type Option = { id: string; name: string; priceDelta: number; isActive: boolean };
type Group = {
  id: string;
  name: string;
  selectionType: 'SINGLE' | 'MULTI';
  minSelect: number;
  maxSelect: number;
  isRequired: boolean;
  options: Option[];
};

export default function OptionsPage() {
  const [groups, setGroups] = useState<Group[]>([]);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ name: '', selectionType: 'SINGLE', minSelect: 1, maxSelect: 1, isRequired: true });
  const [opt, setOpt] = useState({ groupId: '', name: '', priceDelta: 0 });

  async function load() {
    try {
      const data = await api<Group[]>('/option-groups');
      setGroups(data);
      if (!opt.groupId && data[0]) setOpt((o) => ({ ...o, groupId: data[0].id }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được nhóm tuỳ chọn');
    }
  }

  useEffect(() => { load(); }, []);

  async function createGroup(e: FormEvent) {
    e.preventDefault();
    await api('/option-groups', { method: 'POST', body: JSON.stringify(form) });
    await load();
  }

  async function createOption(e: FormEvent) {
    e.preventDefault();
    await api(`/option-groups/${opt.groupId}/options`, {
      method: 'POST',
      body: JSON.stringify({ name: opt.name, priceDelta: Number(opt.priceDelta) }),
    });
    await load();
  }

  return (
    <AdminShell title="Nhóm tuỳ chọn Đường / Đá / Topping">
      {error && <div className="badge b-danger mb-4">{error}</div>}
      <div className="grid lg:grid-cols-3 gap-5">
        {groups.map((g) => (
          <section key={g.id} className="card p-6" style={{ background: g.selectionType === 'MULTI' ? 'var(--p-lav)' : 'var(--p-mint)', boxShadow: 'none' }}>
            <h3 className="font-extrabold text-lg">{g.name}</h3>
            <p className="text-sm mb-3" style={{ color: 'var(--text-2)' }}>
              {g.selectionType === 'SINGLE' ? 'Chọn 1' : 'Chọn nhiều'} · min {g.minSelect} / max {g.maxSelect} · {g.isRequired ? 'Bắt buộc' : 'Tuỳ chọn'}
            </p>
            <div className="flex flex-wrap gap-2">
              {g.options.filter((o) => o.isActive).map((o) => (
                <span key={o.id} className="badge b-neutral">{o.name}{o.priceDelta ? ` +${vnd(o.priceDelta)}` : ''}</span>
              ))}
            </div>
          </section>
        ))}
      </div>
      <div className="grid md:grid-cols-2 gap-5 mt-5">
        <form onSubmit={createGroup} className="card p-6 flex flex-col gap-3">
          <h3 className="font-extrabold">Thêm nhóm tuỳ chọn</h3>
          <input className="input" placeholder="Tên nhóm" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <select className="input" value={form.selectionType} onChange={(e) => setForm({ ...form, selectionType: e.target.value })}>
            <option value="SINGLE">Chọn một</option>
            <option value="MULTI">Chọn nhiều</option>
          </select>
          <button className="btn btn-primary">Lưu nhóm</button>
        </form>
        <form onSubmit={createOption} className="card p-6 flex flex-col gap-3">
          <h3 className="font-extrabold">Thêm lựa chọn</h3>
          <select className="input" value={opt.groupId} onChange={(e) => setOpt({ ...opt, groupId: e.target.value })}>
            {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
          <input className="input" placeholder="Tên lựa chọn" value={opt.name} onChange={(e) => setOpt({ ...opt, name: e.target.value })} />
          <input className="input" type="number" placeholder="Giá cộng thêm" value={opt.priceDelta} onChange={(e) => setOpt({ ...opt, priceDelta: Number(e.target.value) })} />
          <button className="btn btn-primary">Lưu lựa chọn</button>
        </form>
      </div>
    </AdminShell>
  );
}
