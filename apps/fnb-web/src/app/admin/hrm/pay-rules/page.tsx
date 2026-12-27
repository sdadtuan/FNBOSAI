'use client';

import { FormEvent, useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api } from '@/lib/api';

type Rule = { overtimeMultiplier: number; latePenaltyPerMin: number; lateGraceMinutes: number; laborCostTargetPct: number; standardHoursMonth: number };

export default function PayRulesPage() {
  const [form, setForm] = useState<Rule>({ overtimeMultiplier: 1.5, latePenaltyPerMin: 1000, lateGraceMinutes: 5, laborCostTargetPct: 20, standardHoursMonth: 176 });
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');

  useEffect(() => {
    api<Rule>('/hrm/pay-rules').then((r) => setForm({
      overtimeMultiplier: Number(r.overtimeMultiplier),
      latePenaltyPerMin: Number(r.latePenaltyPerMin),
      lateGraceMinutes: Number(r.lateGraceMinutes),
      laborCostTargetPct: Number(r.laborCostTargetPct),
      standardHoursMonth: Number(r.standardHoursMonth || 176),
    })).catch((err) => setError(err instanceof Error ? err.message : 'Không tải được cấu hình lương'));
  }, []);

  async function onSave(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api('/hrm/pay-rules', { method: 'POST', body: JSON.stringify(form) });
      setOk('Đã lưu cấu hình lương');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không lưu được');
    }
  }

  return (
    <AdminShell title="Cấu hình lương">
      {error && <div className="badge b-danger mb-3">{error}</div>}
      {ok && <div className="badge mb-3">{ok}</div>}
      <form onSubmit={onSave} className="card p-6 max-w-lg flex flex-col gap-3">
        <label>Hệ số tăng ca<input className="input" type="number" step="0.1" value={form.overtimeMultiplier} onChange={(e) => setForm({ ...form, overtimeMultiplier: Number(e.target.value) })} /></label>
        <label>Phạt đi trễ / phút<input className="input" type="number" value={form.latePenaltyPerMin} onChange={(e) => setForm({ ...form, latePenaltyPerMin: Number(e.target.value) })} /></label>
        <label>Dung sai đi trễ (phút)<input className="input" type="number" value={form.lateGraceMinutes} onChange={(e) => setForm({ ...form, lateGraceMinutes: Number(e.target.value) })} /></label>
        <label>Ngưỡng Labor Cost %<input className="input" type="number" value={form.laborCostTargetPct} onChange={(e) => setForm({ ...form, laborCostTargetPct: Number(e.target.value) })} /></label>
        <label>Giờ chuẩn tháng<input className="input" type="number" value={form.standardHoursMonth} onChange={(e) => setForm({ ...form, standardHoursMonth: Number(e.target.value) })} /></label>
        <button className="btn btn-primary">Lưu</button>
      </form>
    </AdminShell>
  );
}
