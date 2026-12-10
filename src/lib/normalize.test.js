/*
=====================================================
NORMALIZATION HELPERS — UNIT TESTS
=====================================================

Locks in the email/phone normalization contract that
register and login both depend on: if either side
drifts, mixed-case registrations stop being able to
log in again (the bug these helpers exist to prevent).
===================================================== */


import test from "node:test";
import assert from "node:assert/strict";

import {
  normalizeEmail,
  normalizePhone,
  escapeLikePattern,
  emailMatchPattern
} from "./normalize.js";


test("normalizeEmail trims and lowercases", () => {
  assert.equal(
    normalizeEmail("  Amara@Example.COM "),
    "amara@example.com"
  );
});


test("normalizeEmail is safe for missing input", () => {
  assert.equal(normalizeEmail(undefined), "");
  assert.equal(normalizeEmail(null), "");
  assert.equal(normalizeEmail(123), "123");
});


test("normalizePhone trims only (no reformatting)", () => {
  assert.equal(
    normalizePhone(" 0999 123456 "),
    "0999 123456"
  );
  assert.equal(normalizePhone(undefined), "");
});


test("escapeLikePattern escapes %, _ and backslash", () => {
  assert.equal(
    escapeLikePattern("a_b%c\\d"),
    "a\\_b\\%c\\\\d"
  );
});


test("escapeLikePattern leaves normal email characters alone", () => {
  assert.equal(
    escapeLikePattern("amara@example.com"),
    "amara@example.com"
  );
});


test("emailMatchPattern lowercases and escapes in one step", () => {
  assert.equal(
    emailMatchPattern(" A_B@X.com "),
    "a\\_b@x.com"
  );
});


test("register form and login lookup produce the same pattern", () => {
  /*
    Register stores normalizeEmail(input); login looks
    up emailMatchPattern(input). For a mixed-case,
    space-padded registration the stored value must
    equal the lookup pattern or the customer can never
    log in.
  */
  const stored = normalizeEmail("  Amara.Exel+tag@Example.com ");
  const lookup = emailMatchPattern("AMARA.EXEL+TAG@EXAMPLE.COM");

  assert.equal(stored, lookup);
});
