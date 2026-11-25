/**
 * Outbound URL policy shared by HTTP tools, watches and MCP bridges.
 *
 * Two separate problems were conflated before:
 *  - SSRF: a model-supplied URL could point at loopback, LAN or cloud metadata
 *    endpoints (`169.254.169.254`) and reach services that never expected it.
 *  - credential egress: vault keys were attached to whatever absolute URL the
 *    model produced.
 *
 * `assertSafeFetchUrl` handles the first; `hostAllowedForService` handles the
 * second. Self-hosted integrations (n8n on localhost) stay possible because the
 * explicitly registered baseUrl host is always accepted.
 */

const LOOPBACK_OR_PRIVATE =
  /^(localhost|127(\.\d{1,3}){3}|0\.0\.0\.0|10(\.\d{1,3}){3}|192\.168(\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2}|169\.254(\.\d{1,3}){2}|\[?::1\]?|\[?fd[0-9a-f]{2}:.*|\[?fe80:.*)$/i;

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeUrlError';
  }
}

export function parseUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeUrlError(`Invalid URL: ${raw.slice(0, 120)}`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new UnsafeUrlError(`Only http(s) URLs are allowed (got ${url.protocol})`);
  }
  return url;
}

export function isPrivateHost(hostname: string): boolean {
  return LOOPBACK_OR_PRIVATE.test(hostname.replace(/^\[|\]$/g, ''));
}

/**
 * @param allowedHosts hosts whose http/loopback form is pre-approved (the
 *        registered integration baseUrl), so local n8n instances keep working.
 */
export function assertSafeFetchUrl(raw: string, allowedHosts: Iterable<string> = []): URL {
  const url = parseUrl(raw);
  const approved = new Set(Array.from(allowedHosts, (h) => h.toLowerCase()));
  const host = url.hostname.toLowerCase();

  if (approved.has(host)) return url;

  if (isPrivateHost(host)) {
    throw new UnsafeUrlError(
      `Refusing to contact private/loopback host "${host}" unless it is a registered integration base URL.`
    );
  }
  if (url.protocol !== 'https:') {
    throw new UnsafeUrlError('Public URLs must use https.');
  }
  if (url.username || url.password) {
    throw new UnsafeUrlError('URLs must not embed credentials.');
  }
  return url;
}

const GOOGLE_API_SUFFIXES = ['.googleapis.com'];

/** The Google tool injects a live OAuth bearer token, so the host is pinned. */
export function assertGoogleApiUrl(raw: string): URL {
  const url = parseUrl(raw);
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || !GOOGLE_API_SUFFIXES.some((s) => host.endsWith(s))) {
    throw new UnsafeUrlError(
      `Google API URL must be https://*.googleapis.com (refusing to send a Google token to "${host}").`
    );
  }
  return url;
}

export function hostsFromBaseUrls(...baseUrls: Array<string | undefined>): string[] {
  const hosts: string[] = [];
  for (const base of baseUrls) {
    if (!base) continue;
    try {
      hosts.push(new URL(base).hostname.toLowerCase());
    } catch {
      /* ignore unparseable */
    }
  }
  return hosts;
}
