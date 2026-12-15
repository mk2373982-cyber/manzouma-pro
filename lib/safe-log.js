'use strict';

/**
 * Unified non-fatal error logger for secondary/cleanup catch blocks so
 * background operations never crash the server and never swallow errors silently.
 */
function logNonFatal(context, err) {
  const ts = new Date().toISOString();
  const msg = err && err.message ? err.message : String(err || 'Unknown error');
  console.warn(`[${ts}] [WARN] [${context}]: ${msg}`);
}

module.exports = { logNonFatal };
