/**
 * Single source of truth for the Carbon Hub network settings.
 *
 * `CARBON_PORT` is the canonical variable everywhere (docs, .env, interfaces).
 * `PORT` is still honoured as a fallback so existing shell sessions keep working,
 * but the default is always 4141.
 */
const DEFAULT_HUB_PORT = 4141;
const DEFAULT_HUB_HOST = '127.0.0.1';

function readPort(): number {
  const raw = process.env.CARBON_PORT || process.env.PORT;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 && parsed < 65536 ? Math.trunc(parsed) : DEFAULT_HUB_PORT;
}

export const HUB_PORT = readPort();
// Exposing the unauthenticated desktop hub on a LAN is unsafe. A reverse proxy
// with authentication must be used for remote access instead.
const requestedHost = process.env.CARBON_HOST || DEFAULT_HUB_HOST;
export const HUB_HOST = ['127.0.0.1', 'localhost', '::1'].includes(requestedHost) ? requestedHost : DEFAULT_HUB_HOST;
export const HUB_HTTP = `http://${HUB_HOST}:${HUB_PORT}`;
export const HUB_URL = HUB_HTTP;
