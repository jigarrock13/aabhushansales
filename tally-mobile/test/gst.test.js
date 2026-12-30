import test from 'node:test';
import assert from 'node:assert/strict';
import { computeBill, checkGstin, amountInWords, entryRef, sameState, toPaise, rupeesText, todayIso, financialYearStart, addDays } from '../shared/gst.js';

test('bill totals', () => {
  const inside = computeBill({ lines: [{ qty: 12, rate: 640, gstRate: 3 }] });
  assert.deepEqual([inside.taxable, inside.cgst, inside.sgst, inside.igst, inside.roundOff, inside.total], [768000, 11520, 11520, 0, -40, 791000]);
  const outside = computeBill({ lines: [{ qty: 12, rate: 640, gstRate: 3 }], interState: true, roundToRupee: false });
  assert.deepEqual([outside.igst, outside.cgst, outside.total, outside.roundOff], [23040, 0, 791040, 0]);
  const mixed = computeBill({ lines: [{ qty: 1, rate: 1.005, gstRate: 3 }, { qty: 3, rate: 33.335, disc: 10, gstRate: 18 }], roundToRupee: false });
  assert.deepEqual(mixed.lines.map((l) => l.taxable), [101, 9000]);
  assert.equal(mixed.total, mixed.taxable + mixed.tax);
  assert.equal(computeBill({ lines: [{ qty: 2, rate: 50, gstRate: 3 }], gst: false }).total, 10000);
});
test('GSTIN check digit', () => {
  assert.equal(checkGstin('27AAPFU0939F1ZV').valid, true);
  assert.equal(checkGstin('27aapfu0939f1zv ').state, 'Maharashtra');
  assert.equal(checkGstin('27AAPFU0939F1ZW').valid, false);
  assert.equal(checkGstin('').valid, false);
});
test('words, states, references and dates', () => {
  assert.equal(amountInWords(12345678), 'Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six and Seventy Eight Paise Only');
  assert.equal(amountInWords(100000000), 'Rupees Ten Lakh Only');
  assert.equal(amountInWords(0), 'Rupees Zero Only');
  assert.ok(sameState('Jammu & Kashmir', 'jammu and kashmir')); assert.ok(!sameState('Gujarat', 'Goa'));
  assert.match(entryRef('2f1c9e2a-1111-4222-8333-444455556666'), /^M-[0-9A-Z]{7}$/);
  assert.deepEqual([toPaise('1.005'), rupeesText(-1205), rupeesText(5)], [101, '-12.05', '0.05']);
  assert.equal(todayIso(new Date('2026-12-30T20:00:00Z')), '2026-12-31');
  assert.deepEqual([financialYearStart('2026-03-31'), financialYearStart('2026-04-01'), addDays('2026-02-28', 1)], ['2025-04-01', '2026-04-01', '2026-03-01']);
});
