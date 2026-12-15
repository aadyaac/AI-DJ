// Apple Music developer token for MusicKit on the web. Signed here, on your
// computer, with the MusicKit key from your Apple Developer account, so the
// private key never reaches the browser. Set these before `npm run dev`:
//   APPLE_MUSIC_TEAM_ID      your 10-character Team ID
//   APPLE_MUSIC_KEY_ID       the MusicKit key's ID
//   APPLE_MUSIC_PRIVATE_KEY_PATH  path to the AuthKey_XXXX.p8 file
//     (or APPLE_MUSIC_PRIVATE_KEY with the file's contents)

import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';

let cached: { token: string; expires: number } | null = null;

const base64url = (data: Buffer | string) => Buffer.from(data).toString('base64url');

export function appleConfigured(): boolean {
  return Boolean(
    process.env.APPLE_MUSIC_TEAM_ID &&
      process.env.APPLE_MUSIC_KEY_ID &&
      (process.env.APPLE_MUSIC_PRIVATE_KEY || process.env.APPLE_MUSIC_PRIVATE_KEY_PATH),
  );
}

// A JWT signed with ES256, valid for 30 days (Apple allows up to 6 months).
export function makeDeveloperToken(teamId: string, keyId: string, pem: string, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const header = base64url(JSON.stringify({ alg: 'ES256', kid: keyId }));
  const payload = base64url(JSON.stringify({ iss: teamId, iat, exp: iat + 30 * 24 * 3600 }));
  const signature = sign('sha256', Buffer.from(`${header}.${payload}`), {
    key: createPrivateKey(pem),
    dsaEncoding: 'ieee-p1363', // JWTs want the raw r||s form
  });
  return `${header}.${payload}.${base64url(signature)}`;
}

export function developerToken(): string {
  if (cached && Date.now() < cached.expires) return cached.token;
  const pem = process.env.APPLE_MUSIC_PRIVATE_KEY ?? readFileSync(process.env.APPLE_MUSIC_PRIVATE_KEY_PATH!, 'utf8');
  const token = makeDeveloperToken(process.env.APPLE_MUSIC_TEAM_ID!, process.env.APPLE_MUSIC_KEY_ID!, pem);
  cached = { token, expires: Date.now() + 29 * 24 * 3600 * 1000 };
  return token;
}
