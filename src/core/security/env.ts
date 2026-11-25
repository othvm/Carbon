/**
 * Child-process environments.
 *
 * Every model-generated shell command, Python script and third-party MCP server
 * used to inherit the full `process.env`, including the Telegram bot token, the
 * Google OAuth refresh token, the vault key and any provider API key. A prompt
 * injection therefore only needed to run `env` to exfiltrate every credential
 * Carbon ever held.
 *
 * Children now get a whitelisted environment (plus explicit per-server values).
 * `CARBON_INHERIT_ENV=1` restores the old behaviour for power users.
 */

const SECRET_NAME_RE =
  /(TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|API_?KEY|PRIVATE|VAULT|SESSION|COOKIE|AUTH)/i;

const SAFE_NAME_RE =
  /^(PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|TEMP|TMP|HOME|USERPROFILE|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES|PROGRAMFILES\(X86\)|COMMONPROGRAMFILES|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|OS|LANG|LC_ALL|TZ|PYTHONIOENCODING|PYTHONUNBUFFERED|NODE_ENV|NODE_OPTIONS|CARBON_ROOT|CARBON_PORT|CARBON_HUB_URL|CARBON_ORIGINAL_CWD)$/i;

export function sanitizedChildEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
  if (process.env.CARBON_INHERIT_ENV === '1') {
    return { ...process.env, ...(extra || {}) };
  }

  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (SAFE_NAME_RE.test(key)) {
      env[key] = value;
      continue;
    }
    if (SECRET_NAME_RE.test(key)) continue;
    // Keep ordinary OS variables (windir, username, ...) but drop anything that
    // looks like it was injected by Carbon for an integration.
    if (/^CARBON_/i.test(key) || /^GOOGLE_/i.test(key) || /^TELEGRAM_/i.test(key)) continue;
    env[key] = value;
  }
  return { ...env, ...(extra || {}) };
}
