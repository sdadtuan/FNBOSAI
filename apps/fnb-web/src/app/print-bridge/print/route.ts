import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const token = process.env.PRINT_BRIDGE_TOKEN;
  const base = process.env.PRINT_BRIDGE_URL || process.env.NEXT_PUBLIC_PRINT_BRIDGE_URL || 'http://127.0.0.1:4110';
  if (!token) {
    return NextResponse.json({ ok: false, message: 'PRINT_BRIDGE_TOKEN is required' }, { status: 503 });
  }
  const body = await req.text();
  const res = await fetch(`${base.replace(/\/$/, '')}/print`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Print-Token': token,
    },
    body,
  });
  const text = await res.text();
  return new NextResponse(text, {
    status: res.status,
    headers: { 'Content-Type': res.headers.get('Content-Type') || 'application/json' },
  });
}
