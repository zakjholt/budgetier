import path from 'node:path';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required setting ${name}. See .env.example.`);
  return value;
}

function optional(name: string, fallback = ''): string {
  return process.env[name] ?? fallback;
}

export type Config = ReturnType<typeof loadConfig>;

export function loadConfig() {
  const dataDir = path.resolve(optional('DATA_DIR', './data'));
  const publicUrl = required('PUBLIC_URL').replace(/\/$/, '');
  const mcpToken = required('MCP_TOKEN');
  if (mcpToken.length < 32) throw new Error('MCP_TOKEN must be at least 32 characters. Generate one with: openssl rand -hex 32');
  return {
    publicUrl,
    port: Number(optional('PORT', '3000')),
    dataDir,
    sessionSecret: required('SESSION_SECRET'),
    mcpToken,
    allowedEmails: required('ALLOWED_EMAILS')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
    google: {
      clientId: required('GOOGLE_CLIENT_ID'),
      clientSecret: required('GOOGLE_CLIENT_SECRET'),
      redirectUri: `${publicUrl}/api/auth/google/callback`,
    },
    actual: {
      serverUrl: required('ACTUAL_SERVER_URL').replace(/\/$/, ''),
      password: required('ACTUAL_PASSWORD'),
      syncId: required('ACTUAL_SYNC_ID'),
      encryptionPassword: optional('ACTUAL_ENCRYPTION_PASSWORD') || undefined,
    },
    secureCookies: publicUrl.startsWith('https://'),
  };
}
