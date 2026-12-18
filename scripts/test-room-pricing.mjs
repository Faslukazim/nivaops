import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultMonthlyRent } from '../src/utils/roomPricing.js';

test('booking prices before and after room selection', () => {
  assert.equal(defaultMonthlyRent(), 7500);
  assert.equal(defaultMonthlyRent('standard'), 7500);
  assert.equal(defaultMonthlyRent('', 'ac'), 9000);
  assert.equal(defaultMonthlyRent('5825567d-7db9-4cd8-9985-4abaf7832502'), 9000);
  assert.equal(defaultMonthlyRent('c3cc0ddf-8d1a-4bfa-b807-f8e044d47763'), 8000);
});
