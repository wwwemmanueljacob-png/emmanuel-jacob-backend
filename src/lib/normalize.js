/*
=====================================================
INPUT NORMALIZATION HELPERS
=====================================================

Emails are stored lowercase/trimmed and looked up
case-insensitively, so a customer who registers as
"Amara@Example.com" can log in as "amara@example.com"
(and legacy mixed-case rows keep working).

The LIKE-pattern escaper is required because Supabase
.ilike() treats "%" and "_" as wildcards — "_" is very
common in email addresses.
===================================================== */


export function normalizeEmail(value) {
  return String(value || "")
    .trim()
    .toLowerCase();
}


export function normalizePhone(value) {
  return String(value || "")
    .trim();
}


/*
  Escape a value for use inside a PostgREST
  ilike pattern (%, _ and \ are meaningful).
*/
export function escapeLikePattern(value) {
  return String(value)
    .replace(/[\\%_]/g, char => "\\" + char);
}


/*
  Case-insensitive exact-match pattern for an email:
  matches the normalized form AND any legacy row that
  was stored with different capitalization.
*/
export function emailMatchPattern(value) {
  return escapeLikePattern(normalizeEmail(value));
}
