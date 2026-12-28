'use client';

import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, setSession, SessionUser } from '@/lib/api';
import { homePath } from '@/lib/entitlements';

export default function LoginPage() {
  const router = useRouter();
  const [tenantCode, setTenantCode] = useState('CAFE_ALPHA');
  const [email, setEmail] = useState('owner@cafe-alpha.local');
  const [password, setPassword] = useState('Owner@123');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await api<{ accessToken: string; user: SessionUser }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ tenantCode, email, password }),
      });
      setSession(res.accessToken, res.user);
      router.push(homePath(res.user));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Đăng nhập thất bại');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen grid place-items-center p-6" style={{ background: 'var(--bg)' }}>
      <div className="w-full max-w-5xl grid md:grid-cols-2 gap-6">
        <section
          className="rounded-[28px] p-10 text-white min-h-[420px] flex flex-col justify-between"
          style={{ background: 'var(--g-brand)' }}
        >
          <div>
            <div className="w-14 h-14 rounded-[19px] bg-white/20 grid place-items-center text-2xl font-extrabold">F</div>
            <h1 className="text-4xl font-extrabold mt-6 tracking-tight">FNBOSAI</h1>
            <p className="mt-3 text-white/90 font-medium">
              Nền tảng POS & quản trị chuỗi Cafe / Trà sữa. Đăng nhập quản trị để cấu hình chi nhánh, nhân viên và thực đơn.
            </p>
          </div>
          <a href="/pos/pin" className="btn bg-white text-[#17141f] w-fit">Mở màn hình PIN thu ngân</a>
        </section>
        <form onSubmit={onSubmit} className="card p-8 flex flex-col gap-4">
          <h2 className="text-2xl font-extrabold">Đăng nhập quản trị</h2>
          <p style={{ color: 'var(--text-3)' }}>Dùng mã thương hiệu, email và mật khẩu của nhân viên.</p>
          <label className="font-bold text-sm">Mã thương hiệu
            <input className="input mt-2" value={tenantCode} onChange={(e) => setTenantCode(e.target.value.toUpperCase())} />
          </label>
          <label className="font-bold text-sm">Email
            <input className="input mt-2" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label className="font-bold text-sm">Mật khẩu
            <input className="input mt-2" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          {error && <div className="badge b-danger">{error}</div>}
          <button className="btn btn-primary mt-2" disabled={loading}>
            {loading ? 'Đang đăng nhập...' : 'Vào trang quản trị'}
          </button>
        </form>
      </div>
    </main>
  );
}
