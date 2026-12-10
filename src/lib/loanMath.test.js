import test from "node:test";
import assert from "node:assert/strict";

import {
  addMonths,
  computeLoanTotals,
  computeScheduleAmounts
} from "./loanMath.js";


/* =====================================================
   addMonths
===================================================== */

test("addMonths keeps the day of month when possible", () => {
  const result = addMonths(
    new Date("2026-06-15T12:00:00Z"),
    3
  );

  assert.equal(result.getMonth(), 8); // September
  assert.equal(result.getDate(), 15);
  assert.equal(result.getFullYear(), 2026);
});


test("addMonths clamps January 31 to the last day of February", () => {
  const result = addMonths(
    new Date("2026-01-31T12:00:00Z"),
    1
  );

  assert.equal(result.getMonth(), 1); // February
  assert.equal(result.getDate(), 28); // 2026 is not a leap year
  assert.equal(result.getFullYear(), 2026);
});


test("addMonths clamps to February 29 in a leap year", () => {
  const result = addMonths(
    new Date("2024-01-31T12:00:00Z"),
    1
  );

  assert.equal(result.getMonth(), 1);
  assert.equal(result.getDate(), 29);
});


test("addMonths clamps March 31 to April 30", () => {
  const result = addMonths(
    new Date("2026-03-31T12:00:00Z"),
    1
  );

  assert.equal(result.getMonth(), 3); // April
  assert.equal(result.getDate(), 30);
});


test("addMonths crosses a year boundary", () => {
  const result = addMonths(
    new Date("2026-12-31T12:00:00Z"),
    1
  );

  assert.equal(result.getFullYear(), 2027);
  assert.equal(result.getMonth(), 0); // January
  assert.equal(result.getDate(), 31);
});


test("addMonths with 0 months returns the same calendar day", () => {
  const result = addMonths(
    new Date("2026-03-10T12:00:00Z"),
    0
  );

  assert.equal(result.getDate(), 10);
  assert.equal(result.getMonth(), 2);
});


/* =====================================================
   computeLoanTotals
===================================================== */

test("computeLoanTotals applies flat interest", () => {
  const {
    totalInterest,
    totalAmount,
    monthlyInstallment
  } = computeLoanTotals(100000, 10, 12);

  assert.equal(totalInterest, 120000);
  assert.equal(totalAmount, 220000);
  assert.equal(monthlyInstallment, 220000 / 12);
});


test("computeLoanTotals handles zero interest", () => {
  const {
    totalInterest,
    totalAmount
  } = computeLoanTotals(50000, 0, 6);

  assert.equal(totalInterest, 0);
  assert.equal(totalAmount, 50000);
});


test("computeLoanTotals rounds the total amount to 2 decimals", () => {
  const { totalAmount } = computeLoanTotals(
    1234.56,
    7.5,
    4
  );

  // 1234.56 * 0.075 * 4 = 370.368 -> total 1604.928 -> 1604.93
  assert.equal(totalAmount, 1604.93);
});


test("computeLoanTotals rejects invalid input", () => {
  assert.throws(() => computeLoanTotals(0, 10, 12));
  assert.throws(() => computeLoanTotals(-5, 10, 12));
  assert.throws(() => computeLoanTotals(100, -1, 12));
  assert.throws(() => computeLoanTotals(100, 10, 0));
  assert.throws(() => computeLoanTotals(100, 10, 2.5));
  assert.throws(() => computeLoanTotals(NaN, 10, 12));
});


/* =====================================================
   computeScheduleAmounts
===================================================== */

test("schedule rows sum exactly to the total amount", () => {
  const { totalAmount } = computeLoanTotals(
    100000,
    10,
    12
  );

  const amounts = computeScheduleAmounts(
    totalAmount,
    12
  );

  assert.equal(amounts.length, 12);

  const sum = amounts.reduce((s, a) => s + a, 0);

  assert.equal(
    Number(sum.toFixed(2)),
    totalAmount
  );
});


test("final installment absorbs the rounding remainder", () => {
  // 100 / 3 = 33.333... -> rows must still sum to 100
  const amounts = computeScheduleAmounts(100, 3);

  assert.deepEqual(amounts, [33.33, 33.33, 33.34]);
});


test("every installment is positive for a long odd loan", () => {
  const { totalAmount } = computeLoanTotals(
    98765.43,
    3.7,
    17
  );

  const amounts = computeScheduleAmounts(
    totalAmount,
    17
  );

  assert.equal(amounts.length, 17);

  for (const amount of amounts) {
    assert.ok(amount > 0, `amount ${amount} must be > 0`);
  }

  const sumCents = amounts.reduce(
    (s, a) => s + Math.round(a * 100),
    0
  );

  assert.equal(
    sumCents,
    Math.round(totalAmount * 100)
  );
});


test("schedule amounts match a matrix of real loans", () => {
  const principals = [5000, 12345.67, 100000, 2500000];
  const rates = [0, 2.5, 10, 17.5];
  const durations = [1, 3, 6, 12, 24];

  for (const principal of principals) {
    for (const rate of rates) {
      for (const duration of durations) {
        const { totalAmount } = computeLoanTotals(
          principal,
          rate,
          duration
        );

        const amounts = computeScheduleAmounts(
          totalAmount,
          duration
        );

        assert.equal(amounts.length, duration);

        const sumCents = amounts.reduce(
          (s, a) => s + Math.round(a * 100),
          0
        );

        assert.equal(
          sumCents,
          Math.round(totalAmount * 100),
          `sum mismatch for principal=${principal} rate=${rate} duration=${duration}`
        );

        for (const amount of amounts) {
          assert.ok(amount > 0);
        }
      }
    }
  }
});


test("computeScheduleAmounts rejects invalid input", () => {
  assert.throws(() => computeScheduleAmounts(0, 12));
  assert.throws(() => computeScheduleAmounts(1000, 0));
  assert.throws(() => computeScheduleAmounts(1000, -3));
  assert.throws(() => computeScheduleAmounts(NaN, 12));
});
