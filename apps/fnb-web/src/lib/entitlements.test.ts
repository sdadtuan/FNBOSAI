import assert from 'node:assert/strict';
import { test } from 'node:test';
import { featureForHref, homePath, isHrefEnabled, subscriptionBanner, type SaasMe } from './entitlements.ts';

const base: SaasMe = {
  tenantStatus: 'ACTIVE',
  isPlatform: false,
  state: 'ACTIVE',
  readOnly: false,
  plan: { code: 'PRO', name: 'Pro' },
  subscription: { endAt: '2027-01-01T00:00:00.000Z', graceEndsAt: '2027-01-08T00:00:00.000Z' },
  features: { POS: true, HRM: true, FINANCE: true, BUSINESS: true, PROMOTIONS: true, INVENTORY: true, AI_AGENT: true, TABLES_KDS: true },
};

test('menus of a disabled module are hidden, others stay visible', () => {
  const features = { ...base.features, HRM: false };
  assert.equal(featureForHref('/admin/hrm/payroll'), 'HRM');
  assert.equal(isHrefEnabled('/admin/hrm/payroll', features), false);
  assert.equal(isHrefEnabled('/admin/hrm', features), false);
  assert.equal(isHrefEnabled('/admin/finance/pnl', features), true);
  assert.equal(isHrefEnabled('/admin/dashboard', features), true);
  assert.equal(isHrefEnabled('/admin/hrmx', features), true);
  assert.equal(isHrefEnabled('/admin/hrm/payroll', null), true);
  assert.equal(featureForHref('/admin/ai'), 'AI_AGENT');
  assert.equal(isHrefEnabled('/admin/ai', { ...base.features, AI_AGENT: false }), false);
});

test('home path routes platform admins to /super-admin and cashiers to POS', () => {
  assert.equal(homePath({ roleCode: 'SUPER_ADMIN', isPlatform: true }), '/super-admin');
  assert.equal(homePath({ roleCode: 'SUPER_ADMIN', isPlatform: false }), '/admin/dashboard');
  assert.equal(homePath({ roleCode: 'CASHIER' }), '/pos');
  assert.equal(homePath({ roleCode: 'OWNER' }), '/admin/dashboard');
});

test('subscription banner for read-only, grace, trial and locked tenants', () => {
  assert.equal(subscriptionBanner(base), null);
  assert.equal(subscriptionBanner({ ...base, state: 'READ_ONLY', readOnly: true })?.tone, 'danger');
  assert.match(subscriptionBanner({ ...base, state: 'READ_ONLY', readOnly: true })!.text, /CHỈ XEM/);
  assert.equal(subscriptionBanner({ ...base, state: 'GRACE' })?.tone, 'warn');
  assert.equal(subscriptionBanner({ ...base, state: 'TRIAL' })?.tone, 'info');
  assert.match(subscriptionBanner({ ...base, tenantStatus: 'SUSPENDED' })!.text, /bị khoá/);
  assert.equal(subscriptionBanner({ ...base, isPlatform: true, state: 'READ_ONLY' }), null);
});
