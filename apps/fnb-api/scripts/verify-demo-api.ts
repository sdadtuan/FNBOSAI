/* eslint-disable no-console */
import * as fs from 'fs';
import request from 'supertest';
import { createApp } from '../test/helpers';
import { INestApplication } from '@nestjs/common';

const CREDS = '/Users/quoctuan/Documents/fnbosai-backups/demo-credentials-DEMO_FNB.txt';

function ownerPassword(): string {
  const line = fs.readFileSync(CREDS, 'utf8').split('\n').find((l) => l.startsWith('owner@'))!;
  return line.split('\t').find((p) => p.startsWith('password='))!.slice('password='.length);
}

async function loginDemo(app: INestApplication) {
  const res = await request(app.getHttpServer())
    .post('/api/auth/login')
    .send({
      email: 'owner@demo-fnb.ptt.local',
      password: ownerPassword(),
      tenantCode: 'DEMO_FNB',
    })
    .expect(201);
  return res.body.accessToken as string;
}

async function main() {
  const app = await createApp();
  const token = await loginDemo(app);
  const auth = { Authorization: `Bearer ${token}` };
  const from = '2026-12-29';
  const to = '2026-12-29';

  const checks: Array<{ route: string; count: number }> = [];
  const get = async (path: string) => {
    const res = await request(app.getHttpServer()).get(path).set(auth);
    return res;
  };

  const branches = await get('/api/branches');
  if (branches.status !== 200) {
    console.log('branches_status', branches.status, branches.body);
  }
  const branchId = (branches.body as Array<{ id: string }>)?.[0]?.id;
  if (!branchId) throw new Error('Không lấy được chi nhánh DEMO');
  const menu = await get(`/api/pos/branches/${branchId}/menu`);
  const menuCount = Array.isArray(menu.body?.categories)
    ? menu.body.categories.reduce((s: number, c: { items?: unknown[] }) => s + (c.items?.length ?? 0), 0)
    : 0;
  checks.push({ route: '/pos (menu)', count: menuCount });

  const floor = await get(`/api/tables-kds/branches/${branchId}/floor`);
  const tableCount = (floor.body?.tables as unknown[] | undefined)?.length ?? 0;
  checks.push({ route: '/admin/tables', count: tableCount });

  const stations = await get(`/api/tables-kds/stations?branchId=${branchId}`);
  const stationId = stations.body?.[0]?.id as string;
  const kds = await get(`/api/tables-kds/kds/stations/${stationId}/tickets`);
  checks.push({ route: '/kds', count: kds.body?.length ?? 0 });

  const shifts = await get(`/api/pos/shifts/current?branchId=${branchId}`);
  checks.push({ route: '/reports/cash (ca mở)', count: shifts.body?.status === 'OPEN' ? 1 : 0 });

  const pnl = await get(`/api/finance/pnl/chain?from=${from}&to=${to}`);
  const pnlLines = (pnl.body?.total?.lines ?? pnl.body?.lines) as Array<{ line: number; amount: number }> | undefined;
  const pnlNet = pnlLines?.find((l) => l.line === 3)?.amount ?? 0;
  checks.push({ route: '/finance/pnl', count: pnlNet > 0 ? 1 : 0 });

  const ing = await get('/api/inventory/ingredients');
  checks.push({ route: '/inventory (kho)', count: ing.body?.length ?? 0 });

  const roster = await get(`/api/hrm/rosters?branchId=${branchId}&from=${from}&to=${to}`);
  checks.push({ route: '/hrm', count: roster.body?.length ?? 0 });

  console.log(JSON.stringify({ ok: true, checks, pnl_doanh_thu_thuan: pnlNet }, null, 2));
  await app.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});