import { createHmac, timingSafeEqual } from 'crypto';

const TICKET_TTL_MS = 12 * 60 * 60 * 1000;

export function printTicketSecret() {
  return process.env.PRINT_BRIDGE_TOKEN || '';
}

export function issuePrintTicket(deviceId: string, branchId: string, secret = printTicketSecret(), now = Date.now()) {
  if (!secret) throw new Error('PRINT_BRIDGE_TOKEN is required');
  const exp = now + TICKET_TTL_MS;
  const payload = `${deviceId}.${branchId}.${exp}`;
  const sig = createHmac('sha256', secret).update(payload).digest('hex');
  return { ticket: `v1.${payload}.${sig}`, expiresAt: new Date(exp).toISOString() };
}

export function verifyPrintTicket(
  ticket: string | undefined,
  deviceId: string | undefined,
  branchId: string | undefined,
  secret = printTicketSecret(),
  now = Date.now(),
) {
  if (!ticket || !deviceId || !branchId || !secret) return false;
  const parts = ticket.split('.');
  if (parts.length !== 5 || parts[0] !== 'v1') return false;
  const [, ticketDevice, ticketBranch, expRaw, sig] = parts;
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp < now) return false;
  if (ticketDevice !== deviceId || ticketBranch !== branchId) return false;
  const payload = `${ticketDevice}.${ticketBranch}.${expRaw}`;
  const expected = createHmac('sha256', secret).update(payload).digest('hex');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
