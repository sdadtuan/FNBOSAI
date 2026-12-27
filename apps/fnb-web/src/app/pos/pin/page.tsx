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

type DeviceCreds = { deviceId: string; deviceToken: string };

function deviceKey(code: string, branchId: string) {
  return `fnb_device_${code}_${branchId}`;
}

function readDevice(code: string, branchId: string): DeviceCreds | null {
  const saved = localStorage.getItem(deviceKey(code, branchId));
  return saved ? (JSON.parse(saved) as DeviceCreds) : null;
}

export default function PinPage() {
  const router = useRouter();
  const [tenantCode, setTenantCode] = useState('CAFE_ALPHA');
  const [ctx, setCtx] = useState<PinContext | null>(null);
  const [branchId, setBranchId] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [pin, setPin] = useState('');
  const [msg, setMsg] = useState('');
  const [ok, setOk] = useState(false);
  const [deviceId, setDeviceId] = useState('');
  const [deviceToken, setDeviceToken] = useState('');
  const [hasDevice, setHasDevice] = useState(false);

  function ensureDevice(code: string, nextBranchId: string): DeviceCreds {
    const saved = readDevice(code, nextBranchId);
    if (saved) return saved;
    throw new Error('Thiết bị POS chưa được đăng ký. Chủ quán hoặc quản lý chi nhánh cần đăng ký tại màn hình Thiết bị POS.');
  }

  function savedDevices(code: string): DeviceCreds | null {
    if (branchId) {
      const current = readDevice(code, branchId);
      if (current) return current;
    }
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(`fnb_device_${code}_`)) {
        const raw = localStorage.getItem(key);
        if (raw) return JSON.parse(raw) as DeviceCreds;
      }
    }
    if (deviceId && deviceToken) return { deviceId, deviceToken };
    return null;
  }

  async function loadContext(code = tenantCode) {
    setMsg('');
    try {
      const saved = savedDevices(code);
      setHasDevice(Boolean(saved));
      if (!saved) {
        const base = await api<PinContext>(`/auth/pin-context?tenantCode=${encodeURIComponent(code)}`);
        setCtx(base);
        setBranchId('');
        setMsg('Thiết bị này chưa được đăng ký. Dán mã thiết bị do quản lý cấp.');
        return;
      }
      setDeviceId(saved.deviceId);
      setDeviceToken(saved.deviceToken);
      const data = await api<PinContext>(`/auth/pin-context?tenantCode=${encodeURIComponent(code)}`, {
        headers: { 'X-Device-Id': saved.deviceId, 'X-Device-Token': saved.deviceToken },
      });
      const nextBranchId = data.branches[0]?.id ?? '';
      if (nextBranchId) localStorage.setItem(deviceKey(code, nextBranchId), JSON.stringify(saved));
      setCtx(data);
      setBranchId(nextBranchId);
      if (!data.branches.length) setMsg('Thiết bị không hợp lệ hoặc đã bị thu hồi.');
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
    if (locked || !hasDevice) return;
    if (n === 'C') return setPin('');
    if (n === '←') return setPin((p) => p.slice(0, -1));
    setPin((p) => (p.length >= 6 ? p : p + n));
  }

  async function saveDevice() {
    if (!branchId || !deviceId || !deviceToken) return;
    localStorage.setItem(deviceKey(tenantCode, branchId), JSON.stringify({ deviceId, deviceToken }));
    await loadContext();
  }

  async function submit() {
    if (!branchId || !employeeId || pin.length < 4) return;
    setMsg('');
    setOk(false);
    try {
      const device = ensureDevice(tenantCode, branchId);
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
                  const saved = readDevice(tenantCode, next);
                  setHasDevice(Boolean(saved));
                  if (!saved) {
                    setCtx((prev) => (prev ? { ...prev, employees: [] } : prev));
                    setMsg('Thiết bị này chưa được đăng ký. Dán mã thiết bị do quản lý cấp.');
                    return;
                  }
                  const data = await api<PinContext>(
                    `/auth/pin-context?tenantCode=${encodeURIComponent(tenantCode)}`,
                    { headers: { 'X-Device-Id': saved.deviceId, 'X-Device-Token': saved.deviceToken } },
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
          {!hasDevice && (
            <div className="grid gap-2">
              <input className="input" placeholder="Mã thiết bị" value={deviceId} onChange={(e) => setDeviceId(e.target.value)} />
              <input className="input" placeholder="Token thiết bị" value={deviceToken} onChange={(e) => setDeviceToken(e.target.value)} />
              <button className="btn" type="button" onClick={() => void saveDevice()}>Lưu thiết bị đã đăng ký</button>
            </div>
          )}
          <select className="input" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} disabled={!hasDevice}>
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
        <div className={`grid grid-cols-3 gap-3 max-w-[290px] mx-auto ${locked || !hasDevice ? 'opacity-45 pointer-events-none' : ''}`}>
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
        <a href="/pos/attendance" className="block text-center mt-3 font-bold underline">Chấm công vào/ra ca</a>
        <a href="/login" className="block text-center mt-3 font-bold underline">Về đăng nhập quản trị</a>
      </div>
    </main>
  );
}
