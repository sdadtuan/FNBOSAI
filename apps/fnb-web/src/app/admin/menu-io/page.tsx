'use client';

import { ChangeEvent, useState } from 'react';
import { AdminShell, useSaas } from '@/components/AdminShell';
import { api, ApiError, downloadApi } from '@/lib/api';

type RowError = { row: number; field: string; message: string };
type Preview = {
  totalRows: number;
  create: number;
  update: number;
  canCommit: boolean;
  errors: RowError[];
  items: { sku: string; name: string; category: string; action: 'CREATE' | 'UPDATE'; variants: { size: string; price: number }[] }[];
};

const SAMPLE = 'category,sku,name,size,price,isDefault,optionGroups,isActive\nCà phê,CF-SUA,Cà phê sữa,M,29000,1,Mức đường|Mức đá,1\nCà phê,CF-SUA,Cà phê sữa,L,35000,0,Mức đường|Mức đá,1\n';

export default function MenuIoPage() {
  const saas = useSaas();
  const [csv, setCsv] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [errors, setErrors] = useState<RowError[]>([]);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setCsv(await file.text());
    setPreview(null);
  }

  async function runPreview() {
    setError('');
    setMsg('');
    try {
      const p = await api<Preview>('/menu-io/import/preview', { method: 'POST', body: JSON.stringify({ csv }) });
      setPreview(p);
      setErrors(p.errors);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không đọc được file');
    }
  }

  async function commit() {
    setError('');
    try {
      const res = await api<{ created: number; updated: number; rows: number }>('/menu-io/import/commit', {
        method: 'POST',
        body: JSON.stringify({ csv }),
      });
      setMsg(`Đã nhập ${res.rows} dòng: tạo ${res.created} món, cập nhật ${res.updated} món.`);
      setPreview(null);
    } catch (err) {
      if (err instanceof ApiError && Array.isArray(err.data.errors)) setErrors(err.data.errors as RowError[]);
      setError(err instanceof Error ? err.message : 'Nhập menu thất bại');
    }
  }

  return (
    <AdminShell title="Nhập / xuất thực đơn">
      <div className="grid xl:grid-cols-[.8fr_1.4fr] gap-5">
        <section className="card p-6 flex flex-col gap-3">
          <h3 className="font-extrabold text-lg">Xuất thực đơn</h3>
          <p className="text-sm muted">Mỗi dòng là một size của món. Có thể sửa file rồi nhập lại để cập nhật hàng loạt.</p>
          <div className="flex gap-2">
            <button className="btn btn-primary" onClick={() => downloadApi('/menu-io/export?format=csv', 'thuc-don.csv').catch((e) => setError(e.message))}>Tải CSV</button>
            <button className="btn" onClick={() => downloadApi('/menu-io/export?format=xlsx', 'thuc-don.xlsx').catch((e) => setError(e.message))}>Tải Excel</button>
          </div>
          <h3 className="font-extrabold text-lg mt-4">Cột của file CSV</h3>
          <pre className="text-xs p-3 rounded-2xl overflow-x-auto" style={{ background: 'var(--surface-3)' }}>{SAMPLE}</pre>
          <p className="text-xs muted">
            optionGroups ngăn cách bằng dấu |, phải trùng tên nhóm tuỳ chọn đã có. Món mới được tạo với &quot;không trừ kho&quot; cho tới khi khai báo định lượng.
          </p>
        </section>
        <section className="card p-6 flex flex-col gap-3">
          <h3 className="font-extrabold text-lg">Nhập thực đơn từ CSV</h3>
          <input type="file" accept=".csv,text/csv" onChange={onFile} disabled={saas?.readOnly} />
          <textarea className="input font-mono text-xs" rows={8} placeholder="Hoặc dán nội dung CSV vào đây" value={csv} onChange={(e) => { setCsv(e.target.value); setPreview(null); }} />
          <div className="flex gap-2">
            <button className="btn" disabled={!csv.trim()} onClick={runPreview}>Kiểm tra file</button>
            <button className="btn btn-primary" disabled={!preview?.canCommit || saas?.readOnly} onClick={commit}>Nhập vào thực đơn</button>
          </div>
          {error && <div className="badge b-danger">{error}</div>}
          {msg && <div className="badge b-ok">{msg}</div>}
          {preview && (
            <div className="flex gap-2 flex-wrap">
              <span className="chip">{preview.totalRows} dòng</span>
              <span className="chip">Tạo mới {preview.create} món</span>
              <span className="chip">Cập nhật {preview.update} món</span>
              {!preview.canCommit && <span className="badge b-danger">Có lỗi — sửa file rồi kiểm tra lại, chưa nhập dòng nào</span>}
            </div>
          )}
          {errors.length > 0 && (
            <table>
              <thead><tr><th>Dòng</th><th>Cột</th><th>Lỗi</th></tr></thead>
              <tbody>{errors.map((e, i) => <tr key={i}><td>{e.row}</td><td>{e.field}</td><td>{e.message}</td></tr>)}</tbody>
            </table>
          )}
          {preview && preview.canCommit && (
            <table>
              <thead><tr><th>SKU</th><th>Món</th><th>Nhóm</th><th>Size</th><th></th></tr></thead>
              <tbody>
                {preview.items.map((i) => (
                  <tr key={i.sku}>
                    <td className="font-bold">{i.sku}</td>
                    <td>{i.name}</td>
                    <td>{i.category}</td>
                    <td className="text-xs">{i.variants.map((v) => `${v.size} ${v.price.toLocaleString('vi-VN')}`).join(' · ')}</td>
                    <td><span className={`badge ${i.action === 'CREATE' ? 'b-ok' : 'b-warn'}`}>{i.action === 'CREATE' ? 'Tạo mới' : 'Cập nhật'}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </AdminShell>
  );
}
