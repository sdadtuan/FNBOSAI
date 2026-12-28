'use client';

import { useCallback, useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { api } from '@/lib/api';

type Session = {
  id: string;
  requestedByEmail: string;
  reason: string;
  durationMinutes: number;
  status: 'PENDING' | 'ACTIVE' | 'REJECTED' | 'CLOSED';
  approvedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
};

const STATUS: Record<Session['status'], [string, string]> = {
  PENDING: ['Chờ duyệt', 'b-warn'],
  ACTIVE: ['Đang mở', 'b-ok'],
  REJECTED: ['Đã từ chối', 'b-neutral'],
  CLOSED: ['Đã đóng / hết hạn', 'b-neutral'],
};

const fmt = (v: string | null) => (v ? new Date(v).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : '—');

export default function SupportSessionsPage() {
  const [rows, setRows] = useState<Session[]>([]);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setRows(await api<Session[]>('/support-sessions'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được phiên hỗ trợ');
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function act(id: string, action: 'approve' | 'reject' | 'revoke') {
    setError('');
    try {
      await api(`/support-sessions/${id}/${action}`, { method: 'POST' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Thao tác thất bại');
    }
  }

  return (
    <AdminShell title="Phiên hỗ trợ của PTT">
      <section className="card p-6 mb-5" style={{ background: 'var(--p-lav)', boxShadow: 'none' }}>
        <p className="font-semibold">
          Nhân viên PTT chỉ xem được dữ liệu kinh doanh của cửa hàng khi chủ quán duyệt một phiên hỗ trợ có thời hạn.
          Mọi lần truy cập đều được ghi vào nhật ký Audit. Bạn có thể thu hồi phiên bất cứ lúc nào.
        </p>
      </section>
      {error && <div className="badge b-danger mb-3">{error}</div>}
      <section className="card p-6">
        <table>
          <thead><tr><th>Yêu cầu lúc</th><th>Người yêu cầu</th><th>Lý do</th><th>Thời lượng</th><th>Hết hạn</th><th>Trạng thái</th><th></th></tr></thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.id}>
                <td className="text-xs">{fmt(s.createdAt)}</td>
                <td>{s.requestedByEmail}</td>
                <td style={{ maxWidth: 320 }}>{s.reason}</td>
                <td>{s.durationMinutes} phút</td>
                <td className="text-xs">{fmt(s.expiresAt)}</td>
                <td><span className={`badge ${STATUS[s.status][1]}`}>{STATUS[s.status][0]}</span></td>
                <td className="flex gap-2">
                  {s.status === 'PENDING' && (
                    <>
                      <button className="btn btn-primary" onClick={() => act(s.id, 'approve')}>Duyệt</button>
                      <button className="btn btn-ghost" onClick={() => act(s.id, 'reject')}>Từ chối</button>
                    </>
                  )}
                  {s.status === 'ACTIVE' && <button className="btn" onClick={() => act(s.id, 'revoke')}>Thu hồi</button>}
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td className="muted">Chưa có yêu cầu hỗ trợ</td></tr>}
          </tbody>
        </table>
      </section>
    </AdminShell>
  );
}
