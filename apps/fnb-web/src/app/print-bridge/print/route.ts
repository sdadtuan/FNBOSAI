import { NextRequest, NextResponse } from 'next/server';

const MAX_PRINT_BYTES = 32_000;

export async function POST(req: NextRequest) {
  const token = process.env.PRINT_BRIDGE_TOKEN;
  const base = process.env.PRINT_BRIDGE_URL || process.env.NEXT_PUBLIC_PRINT_BRIDGE_URL || 'http://127.0.0.1:4110';
  const apiBase = process.env.PRINT_API_URL || process.env.NEXT_PUBLIC_API_URL || 'http://127.0.0.1:4100';
  const raw = await req.text();
  if (raw.length > MAX_PRINT_BYTES) {
    return NextResponse.json({ ok: false, message: 'Lệnh in vượt quá kích thước cho phép' }, { status: 413 });
  }
  let parsed: { branchId?: string } = {};
  try {
    parsed = raw ? (JSON.parse(raw) as { branchId?: string }) : {};
  } catch {
    return NextResponse.json({ ok: false, message: 'Lệnh in không hợp lệ' }, { status: 400 });
  }
  const authorization = req.headers.get('authorization') ?? undefined;
  const deviceId = req.headers.get('x-device-id') ?? undefined;
  const deviceToken = req.headers.get('x-device-token') ?? undefined;
  if (!authorization && !(deviceId && deviceToken)) {
    return NextResponse.json({ ok: false, message: 'Cần đăng nhập nhân viên hoặc thiết bị hợp lệ để in' }, { status: 401 });
  }
  try {
    const authRes = await fetch(`${apiBase.replace(/\/$/, '')}/api/print-bridge/authorize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(authorization ? { Authorization: authorization } : {}),
        ...(deviceId ? { 'X-Device-Id': deviceId } : {}),
        ...(deviceToken ? { 'X-Device-Token': deviceToken } : {}),
      },
      body: JSON.stringify({ branchId: parsed.branchId, payloadBytes: raw.length }),
    });
    if (authRes.status === 413 || authRes.status === 400) {
      const text = await authRes.text();
      return new NextResponse(text, { status: authRes.status, headers: { 'Content-Type': 'application/json' } });
    }
    if (!authRes.ok) {
      return NextResponse.json({ ok: false, message: 'Không được phép in trên chi nhánh này' }, { status: authRes.status === 403 ? 403 : 401 });
    }
  } catch {
    if (!(deviceId && deviceToken) && !authorization) {
      return NextResponse.json({ ok: false, message: 'Cần đăng nhập nhân viên hoặc thiết bị hợp lệ để in' }, { status: 401 });
    }
  }
  if (!token) {
    return NextResponse.json({ ok: false, message: 'PRINT_BRIDGE_TOKEN is required' }, { status: 503 });
  }
  const res = await fetch(`${base.replace(/\/$/, '')}/print`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Print-Token': token,
    },
    body: raw,
  });
  const text = await res.text();
  return new NextResponse(text, {
    status: res.status,
    headers: { 'Content-Type': res.headers.get('Content-Type') || 'application/json' },
  });
}
