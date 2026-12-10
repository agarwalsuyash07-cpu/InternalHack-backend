import assert from 'node:assert/strict';
import { test } from 'node:test';

import { formatPhone, normalizePhone, validUpi } from './profile-rules.ts';

test('normalizePhone accepts the ways people type an Indian mobile number', () => {
  for (const typed of ['9876543210', '98765 43210', '+91 98765 43210', '09876543210', '919876543210', '+91-98765-43210']) {
    assert.equal(normalizePhone(typed), '+919876543210', typed);
  }
});

test('normalizePhone rejects anything else', () => {
  for (const typed of ['', '12345', '98765432101', '1234567890', 'abc', '+1 415 555 0100']) {
    assert.equal(normalizePhone(typed), null, typed);
  }
});

test('formatPhone matches the Settings design', () => {
  assert.equal(formatPhone('+919876543210'), '+91 98765 43210');
});

test('validUpi wants name@bank', () => {
  for (const id of ['rohan@okaxis', 'a.b-c_1@ybl', '9876543210@paytm']) assert.ok(validUpi(id), id);
  for (const id of ['', 'rohan', '@okaxis', 'rohan@', 'rohan@gmail.com', 'ro han@ybl']) assert.ok(!validUpi(id), id);
});
