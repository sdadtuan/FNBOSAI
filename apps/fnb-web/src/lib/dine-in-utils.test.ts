import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { splitAmountsEqual, sumMatchesTotal, wasteRatioForStatus } from './dine-in-utils.ts';

describe('dine-in-utils', () => {
  it('waste ratio by kitchen status', () => {
    assert.equal(wasteRatioForStatus('SENT'), 0);
    assert.equal(wasteRatioForStatus('IN_PROGRESS'), 0.5);
    assert.equal(wasteRatioForStatus('DONE'), 1);
  });

  it('split BY_HEAD totals match grand total', () => {
    const amounts = splitAmountsEqual(100_001, 3);
    assert.equal(amounts.length, 3);
    assert.ok(sumMatchesTotal(amounts, 100_001));
    assert.deepEqual(amounts, [33_334, 33_334, 33_333]);
  });

  it('split equal parts for round total', () => {
    const amounts = splitAmountsEqual(90_000, 3);
    assert.ok(sumMatchesTotal(amounts, 90_000));
    assert.deepEqual(amounts, [30_000, 30_000, 30_000]);
  });
});