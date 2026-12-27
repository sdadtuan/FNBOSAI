'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, setSession, SessionUser } from '@/lib/api';

type PinContext = {
  tenant: { code: string; name: string };
  branches: { id: string; code: string; name: string }[];
  employees: {
    id: string;
    fullName: string;
    roleCode: string;
    branchIds: string[];
    pinLockedUntil: string | null;
  }[];
};

export default function PinPage() {
  const router = useRouter();
  const [tenantCode, setTenantCode] = useState('CAFE_ALPHA');
  const [ctx, setCtx] = useState<PinContext | null>(null);
  const [branchId, setBranchId] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [pin, setPin] = useState('');
  const [msg, setMsg] = useState('');
  const [ok, setOk] = useState(false);

  async function ensureDevice(code: string, nextBranchId: string) {
    const key = `fnb_device_${code}_${nextBranchId}`;
    const saved = localStorage.getItem(key);
    if (saved) return JSON.parse(saved) as { deviceId: string; deviceToken: string };
    const registered = await api<{ deviceId: string; deviceToken: string }>('/auth/pos-device', {
      method: 'POST',
      body: JSON.stringify({ tenantCode: code, branchId: nextBranchId, name: 'POS quầy' }),
    });
    localStorage.setItem(key, JSON.stringify(registered));
    return registered;
  }

  async function loadContext(code = tenantCode) {
    setMsg('');
    try {
      const base = await api<PinContext>(`/auth/pin-context?tenantCode=${encodeURIComponent(code)}`);
      const nextBranchId = branchId && base.branches.some((b) => b.id === branchId) ? branchId : base.branches[0]?.id ?? '';
      let data = base;
      if (nextBranchId) {
        const device = await ensureDevice(code, nextBranchId);
        data = await api<PinContext>(
          `/auth/pin-context?tenantCode=${encodeURIComponent(code)}&deviceId=${encodeURIComponent(device.deviceId)}&deviceToken=${encodeURIComponent(device.deviceToken)}`,
        );
      }
      setCtx(data);
      setBranchId(nextBranchId);
    } catch (err) {
      setCtx(null);
      setMsg(err instanceof Error ? err.message : 'Không tải được thương hiệu');
    }
  }

  useEffect(() => {
    loadContext('CAFE_ALPHA');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const staff = useMemo(
    () => ctx?.employees.filter((e) => e.branchIds.includes(branchId)) ?? [],
    [ctx, branchId],
  );

  useEffect(() => {
    setEmployeeId(staff[0]?.id ?? '');
    setPin('');
  }, [staff]);

  const selected = staff.find((e) => e.id === employeeId);
  const locked = selected?.pinLockedUntil && new Date(selected.pinLockedUntil) > new Date();

  function press(n: string) {
    if (locked) return;
    if (n === 'C') return setPin('');
    if (n === '←') return setPin((p) => p.slice(0, -1));
    setPin((p) => (p.length >= 6 ? p : p + n));
  }

  async function submit() {
    if (!branchId || !employeeId || pin.length < 4) return;
    setMsg('');
    setOk(false);
    try {
      const device = await ensureDevice(tenantCode, branchId);
      const res = await api<{ accessToken: string; user: SessionUser }>('/auth/pin-login', {
        method: 'POST',
        body: JSON.stringify({
          tenantCode,
          branchId,
          employeeId,
          pin,
          deviceId: device.deviceId,
          deviceToken: device.deviceToken,
        }),
      });
      setSession(res.accessToken, { ...res.user, branchId: branchId } as SessionUser);
      setOk(true);
      setMsg(`Xin chào ${res.user.fullName}! Đang vào POS...`);
      setPin('');
      router.push('/pos');
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'PIN không đúng');
      setPin('');
      await loadContext();
    }
  }

  useEffect(() => {
    if (pin.length === 6) submit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin]);

  return (
    <main className="min-h-screen p-6 grid place-items-center" style={{ background: 'var(--bg)' }}>
      <div className="w-full max-w-xl rounded-[28px] p-8 text-white" style={{ background: 'linear-gradient(160deg, #FFB800 0%, #FF8A00 100%)' }}>
        <h1 className="text-3xl font-extrabold">Đăng nhập PIN</h1>
        <p className="mt-1 font-semibold text-white/90">Dành cho thu ngân và pha chế tại quầy</p>
        <div className="grid gap-3 mt-6">
          <div className="flex gap-2">
            <input className="input" value={tenantCode} onChange={(e) => setTenantCode(e.target.value.toUpperCase())} />
            <button className="btn" type="button" onClick={() => loadContext()}>Tải</button>
          </div>
          <select
            className="input"
            value={branchId}
            onChange={(e) => {
              const next = e.target.value;
              setBranchId(next);
              void (async () => {
                try {
                  const device = await ensureDevice(tenantCode, next);
                  const data = await api<PinContext>(
                    `/auth/pin-context?tenantCode=${encodeURIComponent(tenantCode)}&deviceId=${encodeURIComponent(device.deviceId)}&deviceToken=${encodeURIComponent(device.deviceToken)}`,
                  );
                  setCtx(data);
                } catch (err) {
                  setMsg(err instanceof Error ? err.message : 'Không tải được danh sách nhân viên');
                }
              })();
            }}
          >
            {ctx?.branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
          <select className="input" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
            {staff.map((e) => (
              <option key={e.id} value={e.id}>{e.fullName} · {e.roleCode}</option>
            ))}
          </select>
        </div>
        <div className="flex justify-center gap-3 my-5">
          {Array.from({ length: 6 }).map((_, i) => (
            <span key={i} className={`w-4 h-4 rounded-full border-[3px] ${pin.length > i ? 'bg-white border-white' : 'border-white/70'}`} />
          ))}
        </div>
        <div className={`text-center font-extrabold min-h-6 mb-3 ${ok ? 'text-emerald-950 bg-white/80 rounded-xl py-1' : ''}`}>
          {locked ? 'PIN đang bị khoá. Nhờ quản lý mở khoá hoặc đợi hết 15 phút.' : msg}
        </div>
        <div className={`grid grid-cols-3 gap-3 max-w-[290px] mx-auto ${locked ? 'opacity-45 pointer-events-none' : ''}`}>
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '←'].map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => press(n)}
              className="h-16 w-16 justify-self-center rounded-full bg-white text-[#7A3E00] text-2xl font-extrabold"
            >
              {n}
            </button>
          ))}
        </div>
        <p className="text-center mt-4 text-sm font-semibold">PIN mẫu thu ngân CAFE_ALPHA: 111111</p>
        <a href="/login" className="block text-center mt-3 font-bold underline">Về đăng nhập quản trị</a>
      </div>
    </main>
  );
}
