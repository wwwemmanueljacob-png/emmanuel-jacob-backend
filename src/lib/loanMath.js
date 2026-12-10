/*
=====================================================
LOAN MATH (pure functions)
=====================================================

The interest, installment and due-date calculations
that decide how much money customers repay. Kept free
of I/O so they can be unit tested with `node --test`.

All rounding behaviour is intentionally identical to
the original inline implementation in server.js:

  total interest  = principal × rate% × months
  total amount    = round(principal + interest, 2)
  installment     = total / months (rounded per row,
                    final row absorbs the rounding
                    remainder so rows sum exactly to
                    the total amount)
===================================================== */


/*
  Add months to a date without skipping over the
  intended month: January 31 + 1 month becomes the
  last day of February, not March 2/3.
*/
export function addMonths(date, months) {

  const result =
    new Date(date);

  const originalDay =
    result.getDate();

  result.setDate(1);

  result.setMonth(
    result.getMonth() + months
  );

  const lastDayOfMonth =
    new Date(
      result.getFullYear(),
      result.getMonth() + 1,
      0
    ).getDate();

  result.setDate(
    Math.min(
      originalDay,
      lastDayOfMonth
    )
  );

  return result;

}


/*
  Flat-interest totals.

  Returns:
    totalInterest   – raw interest (unrounded)
    totalAmount     – principal + interest, rounded to 2dp
    monthlyInstallment – totalAmount / duration (unrounded)
*/
export function computeLoanTotals(
  principal,
  interestRate,
  durationMonths
) {

  if (
    !Number.isFinite(principal) ||
    principal <= 0
  ) {
    throw new Error(
      "principal must be a positive finite number"
    );
  }

  if (
    !Number.isFinite(interestRate) ||
    interestRate < 0
  ) {
    throw new Error(
      "interestRate must be a non-negative finite number"
    );
  }

  if (
    !Number.isInteger(durationMonths) ||
    durationMonths <= 0
  ) {
    throw new Error(
      "durationMonths must be a positive integer"
    );
  }

  const totalInterest =
    principal *
    (interestRate / 100) *
    durationMonths;

  const totalAmount =
    Number(
      (principal + totalInterest).toFixed(2)
    );

  const monthlyInstallment =
    totalAmount /
    durationMonths;

  return {
    totalInterest,
    totalAmount,
    monthlyInstallment
  };

}


/*
  Per-installment amounts for a flat loan.

  Every row except the last is the installment rounded
  to 2dp; the last row absorbs the rounding remainder so
  the rows always sum EXACTLY to totalAmount.
*/
export function computeScheduleAmounts(
  totalAmount,
  durationMonths
) {

  if (
    !Number.isFinite(totalAmount) ||
    totalAmount <= 0
  ) {
    throw new Error(
      "totalAmount must be a positive finite number"
    );
  }

  if (
    !Number.isInteger(durationMonths) ||
    durationMonths <= 0
  ) {
    throw new Error(
      "durationMonths must be a positive integer"
    );
  }

  const monthlyInstallment =
    totalAmount /
    durationMonths;

  const amounts = [];

  let scheduledBeforeFinal = 0;

  for (
    let installmentNumber = 1;
    installmentNumber <= durationMonths;
    installmentNumber++
  ) {

    let amountDue;

    if (
      installmentNumber === durationMonths
    ) {

      amountDue =
        totalAmount -
        scheduledBeforeFinal;

    } else {

      amountDue =
        Number(
          monthlyInstallment.toFixed(2)
        );

      scheduledBeforeFinal +=
        amountDue;

    }

    amounts.push(
      Number(amountDue.toFixed(2))
    );

  }

  return amounts;

}
