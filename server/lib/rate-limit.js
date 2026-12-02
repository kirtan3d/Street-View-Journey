/**
 * Minimal fixed-window rate limiter keyed by client IP.
 * Keeps the project dependency-light while still protecting the proxied,
 * billable Google API endpoints. Exported as a factory so routes can mount
 * their own windows/caps (see server/index.js).
 */

/**
 * Create a rate-limiting middleware.
 * @param {number} windowMs sliding window length in milliseconds
 * @param {number} max requests allowed per window per IP
 * @param {string} message error body sent when the cap is exceeded
 */
function createRateLimit(windowMs, max, message) {
  const hits = new Map(); // ip -> { count, resetAt }
  setInterval(() => {
    const now = Date.now();
    for (const [ip, entry] of hits) {
      if (now > entry.resetAt) hits.delete(ip);
    }
  }, windowMs).unref();

  return (req, res, next) => {
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || now > entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    res.setHeader('X-RateLimit-Limit', max);
    res.setHeader('X-RateLimit-Remaining', Math.max(0, max - entry.count));
    if (entry.count > max) {
      res.setHeader('Retry-After', Math.ceil((entry.resetAt - now) / 1000));
      return res.status(429).json({ error: message });
    }
    next();
  };
}

module.exports = { createRateLimit };
