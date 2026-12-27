import { Prisma } from '@prisma/client';

export function toNumber(value: Prisma.Decimal | number | string | null | undefined): number {
  if (value == null) return 0;
  return Number(value);
}

export function toDecimal(value: number): Prisma.Decimal {
  return new Prisma.Decimal(Math.round(value));
}

export function roundToUnit(amount: number, unit: number): number {
  if (!unit || unit <= 1) return Math.round(amount);
  return Math.round(amount / unit) * unit;
}

export function serializeDecimals(value: unknown): unknown {
  if (value == null) return value;
  if (value instanceof Prisma.Decimal) return Number(value);
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(serializeDecimals);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = serializeDecimals(v);
    }
    return out;
  }
  return value;
}
