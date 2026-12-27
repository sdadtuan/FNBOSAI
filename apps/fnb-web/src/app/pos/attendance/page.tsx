'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { api, getUser } from '@/lib/api';

type PinContext = {
  tenant: { code: string; name: string };
  branches: { id: string; code: string; name: string }[];
  employees: { id: string; fullName: string; branchIds: string[] }[];
};

function deviceKey(code: string, branchId: string) {
  return `fnb_device_${code}_${branchId}`;
}

export default function AttendancePage() {
  const [tenantCode, setTenantCode] = useState('CAFE_ALPHA');
  const [ctx, setCtx] = useState<PinContext | null>(null);
  const [branchId, setBranchId] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [pin, setPin] = useState('');
  const [qrToken, setQrToken] = useState('');
  const [method, setMethod] = useState<'PIN' | 'QR'>('PIN');
  const [msg, setMsg] = useState('');
  const [deviceId, setDeviceId] = useState('');
  const [deviceToken, setDeviceToken] = useState('');
  const [adj, setAdj] = useState({ workDate: '', reason: '', requestedIn: '08:00', requestedOut: '17:00' });
  const videoRef = useRef<HTMLVideoElement | null>(null);

  async function load(code = tenantCode) {
    try {
      let saved: string | null = null;
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key?.startsWith(`fnb_device_${code}_`)) {
          saved = localStorage.getItem(key);
          if (saved) break;
        }
      }
      if (!saved) {
        const bare = await api<PinContext>(`/auth/pin-context?tenantCode=${encodeURIComponent(code)}`);
        setCtx(bare);
        setBranchId('');
        setMsg('Thiết bị POS chưa đăng ký. Đăng ký tại màn hình Thiết bị.');
        return;
      }
      const creds = JSON.parse(saved) as { deviceId: string; deviceToken: string };
      setDeviceId(creds.deviceId);
      setDeviceToken(creds.deviceToken);
      const data = await api<PinContext>(`/auth/pin-context?tenantCode=${encodeURIComponent(code)}`, {
        headers: { 'X-Device-Id': creds.deviceId, 'X-Device-Token': creds.deviceToken },
      });
      const nextBranch = data.branches[0]?.id ?? '';
      setCtx(data);
      setBranchId(nextBranch);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Không tải được dữ liệu chấm công');
    }
  }

  useEffect(() => { void load('CAFE_ALPHA'); }, []);

  const staff = useMemo(() => ctx?.employees.filter((e) => e.branchIds.includes(branchId)) ?? [], [ctx, branchId]);

  async function scanQr() {
    setMsg('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      const Detector = (window as unknown as { BarcodeDetector?: new (opts: { formats: string[] }) => { detect: (src: HTMLVideoElement) => Promise<Array<{ rawValue: string }>> } }).BarcodeDetector;
      if (!Detector || !videoRef.current) {
        setMsg('Trình duyệt chưa hỗ trợ quét QR, hãy dán mã QR');
        return;
      }
      const detector = new Detector({ formats: ['qr_code'] });
      const codes = await detector.detect(videoRef.current);
      if (codes[0]?.rawValue) {
        setQrToken(codes[0].rawValue);
        setMethod('QR');
        setMsg('Đã quét QR');
      }
      stream.getTracks().forEach((t) => t.stop());
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Không mở được camera');
    }
  }

  async function requestAdjustment() {
    const user = getUser();
    if (!user) {
      setMsg('Cần đăng nhập để gửi bổ sung công');
      return;
    }
    try {
      await api('/hrm/attendance/adjustments', {
        method: 'POST',
        body: JSON.stringify({ employeeId: user.id, workDate: adj.workDate, reason: adj.reason, requestedIn: adj.requestedIn, requestedOut: adj.requestedOut }),
      });
      setMsg('Đã gửi yêu cầu bổ sung công');
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Không gửi được bổ sung công');
    }
  }

  async function clock(direction: 'IN' | 'OUT') {
    setMsg('');
    try {
      const body = {
        tenantCode,
        branchId,
        deviceId,
        deviceToken,
        method,
        direction,
        ...(method === 'PIN' ? { employeeId, pin } : { qrToken }),
      };
      const res = await api<{ lateMinutes: number; earlyMinutes: number; punchedAt: string }>('/hrm/attendance/clock', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setMsg(`${direction === 'IN' ? 'Vào ca' : 'Ra ca'} lúc ${new Date(res.punchedAt).toLocaleTimeString('vi-VN')}${res.lateMinutes ? ` · trễ ${res.lateMinutes} phút` : ''}${res.earlyMinutes ? ` · sớm ${res.earlyMinutes} phút` : ''}`);
      setPin('');
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Chấm công thất bại');
    }
  }

  return (
    <div className="min-h-screen p-6" style={{ background: 'var(--bg)' }}>
      <div className="max-w-lg mx-auto card p-6">
        <h1 className="text-2xl font-extrabold mb-4">Chấm công POS</h1>
        {msg && <div className="badge mb-3">{msg}</div>}
        <div className="flex flex-col gap-2">
          <input className="input" value={tenantCode} onChange={(e) => setTenantCode(e.target.value)} />
          <button className="btn" onClick={() => void load(tenantCode)}>Tải chi nhánh</button>
          <select className="input" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            {ctx?.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <div className="flex gap-2">
            <button className={`btn ${method === 'PIN' ? 'btn-primary' : ''}`} onClick={() => setMethod('PIN')}>PIN</button>
            <button className={`btn ${method === 'QR' ? 'btn-primary' : ''}`} onClick={() => setMethod('QR')}>QR</button>
          </div>
          {method === 'PIN' ? (
            <>
              <select className="input" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
                <option value="">Chọn nhân viên</option>
                {staff.map((e) => <option key={e.id} value={e.id}>{e.fullName}</option>)}
              </select>
              <input className="input" type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="PIN" />
            </>
          ) : (
            <>
              <input className="input" value={qrToken} onChange={(e) => setQrToken(e.target.value)} placeholder="Mã QR nhân viên" />
              <video ref={videoRef} className="w-full rounded" muted playsInline />
              <button className="btn" onClick={() => void scanQr()}>Quét QR</button>
            </>
          )}
          <div className="border-t pt-3 mt-2">
            <h2 className="font-extrabold mb-2">Bổ sung công</h2>
            <input className="input mb-2" type="date" value={adj.workDate} onChange={(e) => setAdj({ ...adj, workDate: e.target.value })} />
            <input className="input mb-2" value={adj.reason} onChange={(e) => setAdj({ ...adj, reason: e.target.value })} placeholder="Lý do" />
            <div className="flex gap-2 mb-2">
              <input className="input" value={adj.requestedIn} onChange={(e) => setAdj({ ...adj, requestedIn: e.target.value })} placeholder="Giờ vào" />
              <input className="input" value={adj.requestedOut} onChange={(e) => setAdj({ ...adj, requestedOut: e.target.value })} placeholder="Giờ ra" />
            </div>
            <button className="btn" onClick={() => void requestAdjustment()}>Gửi bổ sung công</button>
          </div>
          <div className="flex gap-2">
            <button className="btn btn-primary" onClick={() => void clock('IN')}>Vào ca</button>
            <button className="btn" onClick={() => void clock('OUT')}>Ra ca</button>
          </div>
          <a className="text-sm" href="/pos/pin">Về đăng nhập POS</a>
        </div>
      </div>
    </div>
  );
}
