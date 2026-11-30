/**
 * Building the environment a child process runs with.
 *
 * Windows environment variable names are case-insensitive at the OS level, but
 * a plain object is not: `{...process.env, HTTP_PROXY: x}` can end up holding
 * both `Http_Proxy` (inherited) and `HTTP_PROXY` (added), and which one the
 * child reads is not defined. The names are collapsed to one casing on
 * Windows so the proxy actually takes effect.
 */
export function buildChildEnvironment(
  base: NodeJS.ProcessEnv,
  overrides: Record<string, string | undefined> = {},
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};

  const put = (key: string, value: string | undefined) => {
    if (value === undefined) return;
    if (platform !== 'win32') {
      env[key] = value;
      return;
    }
    const upper = key.toUpperCase();
    // Drop any inherited spelling of the same name before setting it.
    for (const existing of Object.keys(env)) {
      if (existing.toUpperCase() === upper) delete env[existing];
    }
    env[upper] = value;
  };

  for (const [key, value] of Object.entries(base)) put(key, value);
  for (const [key, value] of Object.entries(overrides)) {
    if (typeof value === 'string' && value.trim() !== '') put(key, value.trim());
  }

  return env;
}