import assert from 'node:assert/strict';
import test from 'node:test';
import { shouldRetryRequest } from './api-retry.ts';

test('retries GET requests', () => {
  assert.equal(shouldRetryRequest('GET', undefined), true);
});

test('retries writes only when idempotencyKey stays the same', () => {
  assert.equal(shouldRetryRequest('POST', JSON.stringify({ idempotencyKey: 'abc' })), true);
  assert.equal(shouldRetryRequest('POST', JSON.stringify({ supplierName: 'NCC' })), false);
  assert.equal(shouldRetryRequest('PATCH', JSON.stringify({ name: 'x' })), false);
});
