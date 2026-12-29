'use client';

import { AdminShell } from '@/components/AdminShell';
import { useEffect, useState } from 'react';
import { api, getUser } from '@/lib/api';

export default function AdminTablesPage() {
  const branchId = getUser()?.branchIds?.[0];
  const [floor, setFloor] = useState<{ areas: unknown[]; tables: { id: string; code: string; name: string; status: string }[] } | null>(null);

  useEffect(() => {
    if (!branchId) return;
    api<{ areas: unknown[]; tables: { id: string; code: string; name: string; status: string }[] }>(
      `/tables-kds/branches/${branchId}/floor`,
    )
      .then(setFloor)
      .catch(() => setFloor(null));
  }, [branchId]);

  return (
    <AdminShell title="Sơ đồ bàn">
      <p className="muted">Kéo–thả chi tiết sẽ mở rộng theo Bento v2; hiện xem trạng thái bàn theo khu.</p>
      <div className="grid-cards" style={{ marginTop: 16 }}>
        {floor?.tables.map((t) => (
          <div key={t.id} className="card bento">
            <strong>{t.name}</strong>
            <span className="badge">{t.status}</span>
            <code>{t.code}</code>
          </div>
        ))}
      </div>
    </AdminShell>
  );
}