import semver from 'semver';

export interface Config {
  databaseUrl: string;
  githubClientId: string;
  githubClientSecret: string;
  /** Lowercase org logins. */
  orgs: string[];
  publicUrl: string | null;
  /** Exact origins, e.g. https://askright.example.com */
  allowedOrigins: string[];
  storeUploader: boolean;
  secret: string;
  minCliVersion: string;
  port: number;
  host: string;
}

export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  }
}

const list = (value: string | undefined) =>
  (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

/** Read and validate the server settings. Throws ConfigError listing every problem at once. */
export function loadConfig(env: NodeJS.ProcessEnv, serverVersion: string): Config {
  const problems: string[] = [];
  const required = (name: string): string => {
    const v = env[name]?.trim();
    if (!v) problems.push(`${name} is required.`);
    return v ?? '';
  };

  const databaseUrl = required('DATABASE_URL');
  if (databaseUrl) {
    // A password with an unencoded `/`, `?` or `#` makes the URL unparseable; say so instead of failing to connect.
    let ok = false;
    try {
      ok = /^postgres(ql)?:$/.test(new URL(databaseUrl).protocol);
    } catch {
      ok = false;
    }
    if (!ok) problems.push('DATABASE_URL is not a valid postgres:// URL. Percent-encode special characters in the password, or use letters and digits only.');
  }
  const githubClientId = required('GITHUB_CLIENT_ID');
  const githubClientSecret = required('GITHUB_CLIENT_SECRET');

  const orgs = [...new Set(list(env.ASKRIGHT_GITHUB_ORGS).map((o) => o.toLowerCase()))];
  if (!orgs.length) problems.push('ASKRIGHT_GITHUB_ORGS is required: a comma-separated list of GitHub organizations.');
  for (const org of orgs) if (!/^[a-z0-9-]+$/.test(org)) problems.push(`ASKRIGHT_GITHUB_ORGS: "${org}" is not a valid GitHub organization name.`);

  let publicUrl: string | null = null;
  if (env.ASKRIGHT_PUBLIC_URL?.trim()) {
    try {
      const u = new URL(env.ASKRIGHT_PUBLIC_URL.trim());
      if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error();
      publicUrl = u.toString().replace(/\/$/, '');
    } catch {
      problems.push(`ASKRIGHT_PUBLIC_URL: "${env.ASKRIGHT_PUBLIC_URL}" is not an http(s) URL.`);
    }
  }

  const allowedOrigins: string[] = [];
  for (const o of list(env.ASKRIGHT_ALLOWED_ORIGINS)) {
    let origin: string | null = null;
    try {
      origin = new URL(o).origin;
    } catch {
      // reported below
    }
    if (!origin || origin === 'null' || origin !== o.replace(/\/$/, '')) {
      problems.push(`ASKRIGHT_ALLOWED_ORIGINS: "${o}" is not an exact origin such as https://dashboard.example.com (no path).`);
    } else allowedOrigins.push(origin);
  }

  let storeUploader = true;
  const su = env.ASKRIGHT_STORE_UPLOADER?.trim().toLowerCase();
  if (su) {
    if (['true', '1', 'yes', 'on'].includes(su)) storeUploader = true;
    else if (['false', '0', 'no', 'off'].includes(su)) storeUploader = false;
    else problems.push(`ASKRIGHT_STORE_UPLOADER must be true or false, not "${env.ASKRIGHT_STORE_UPLOADER}".`);
  }

  const secret = env.ASKRIGHT_SECRET ?? '';
  if (!secret) problems.push('ASKRIGHT_SECRET is required: 32 or more random characters (for example `openssl rand -base64 48`).');
  else if (secret.length < 32) problems.push(`ASKRIGHT_SECRET must be at least 32 characters (it has ${secret.length}).`);

  const own = semver.parse(serverVersion);
  // A prerelease server (0.4.0-rc.1) also accepts the prereleases of its major.minor.0, which sort below 0.4.0.
  let minCliVersion = own ? `${own.major}.${own.minor}.0${own.prerelease.length ? '-0' : ''}` : '0.0.0';
  if (env.ASKRIGHT_MIN_CLI_VERSION?.trim()) {
    const v = semver.valid(env.ASKRIGHT_MIN_CLI_VERSION.trim());
    if (!v) problems.push(`ASKRIGHT_MIN_CLI_VERSION: "${env.ASKRIGHT_MIN_CLI_VERSION}" is not a version such as 0.2.0.`);
    else minCliVersion = v;
  }

  let port = 8080;
  if (env.PORT?.trim()) {
    port = Number(env.PORT);
    if (!Number.isInteger(port) || port < 0 || port > 65535) problems.push(`PORT must be a number from 0 to 65535, not "${env.PORT}".`);
  }
  const host = env.HOST?.trim() || '127.0.0.1';

  if (problems.length) throw new ConfigError(problems);
  return { databaseUrl, githubClientId, githubClientSecret, orgs, publicUrl, allowedOrigins, storeUploader, secret, minCliVersion, port, host };
}
