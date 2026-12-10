/*
=====================================================
IN-MEMORY RATE LIMITER
=====================================================

Small dependency-free sliding-window limiter used on
authentication and other abuse-prone endpoints.

Limits are per IP address and live in process memory,
which is enough to slow down brute force against a
single instance. If the API is ever scaled to multiple
instances, move the counter to Supabase/Redis.
===================================================== */

const buckets = new Map();

const MAX_BUCKETS = 10000;


function clientKey(req) {

  const forwarded =
    req.headers["x-forwarded-for"];

  if (typeof forwarded === "string" && forwarded) {

    const hops = forwarded
      .split(",")
      .map(value => value.trim())
      .filter(Boolean);

    if (hops.length) {

      /*
        The nearest proxy APPENDS the client address it
        observed, so the right-most entry is the real
        client. The left-most (used previously) can be
        forged by the client to rotate keys on every
        request and bypass rate limiting entirely.
      */
      return hops[hops.length - 1];

    }

  }

  return (
    req.ip ||
    req.socket?.remoteAddress ||
    "unknown"
  );
}


function prune(now) {
  if (buckets.size <= MAX_BUCKETS) {
    return;
  }

  for (const [key, entry] of buckets) {
    if (entry.resetAt <= now) {
      buckets.delete(key);
    }
  }
}


/*
  Usage:

    router.post(
      "/path",
      rateLimit({ windowMs: 15 * 60 * 1000, max: 10, name: "login" }),
      handler
    );
*/
export function rateLimit({
  windowMs = 15 * 60 * 1000,
  max = 10,
  name = "default"
} = {}) {

  return function rateLimitMiddleware(req, res, next) {
    const now = Date.now();

    prune(now);

    const key =
      name + ":" + clientKey(req);

    let entry = buckets.get(key);

    if (!entry || entry.resetAt <= now) {
      entry = {
        count: 0,
        resetAt: now + windowMs
      };

      buckets.set(key, entry);
    }

    entry.count += 1;

    if (entry.count > max) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((entry.resetAt - now) / 1000)
      );

      res.setHeader(
        "Retry-After",
        String(retryAfterSeconds)
      );

      return res.status(429).json({
        success: false,
        message:
          "Too many requests. Please try again later."
      });
    }

    return next();
  };

}
