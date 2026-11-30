// Verifies Firebase ID tokens without any stored secret, and checks membership by calling
// Firestore with the user's own token, so Firestore security rules decide who is a member.

const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let jwksCache = null, jwksFetchedAt = 0;

export async function fetchGoogleJwks(fetchFn = fetch, now = Date.now()) {
  if (jwksCache && now - jwksFetchedAt < 3600_000) return jwksCache;
  const res = await fetchFn(JWKS_URL);
  if (!res.ok) throw new Error('could not load signing keys');
  jwksCache = await res.json();
  jwksFetchedAt = now;
  return jwksCache;
}

function b64urlToBytes(s) {
  const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}

function decodeJson(part) {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(part)));
}

/**
 * Checks an ID token: RS256 signature with Google's key, issuer, audience, expiry and subject.
 * @returns {Promise<{uid:string, email?:string}>}
 */
export async function verifyFirebaseIdToken(token, { projectId, getJwks, now }) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('malformed token');
  const [h, p, s] = parts;
  const header = decodeJson(h), payload = decodeJson(p);
  if (header.alg !== 'RS256' || !header.kid) throw new Error('unsupported token');
  const jwks = await getJwks();
  const jwk = (jwks.keys || []).find(k => k.kid === header.kid);
  if (!jwk) throw new Error('unknown signing key');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(s), new TextEncoder().encode(`${h}.${p}`));
  if (!ok) throw new Error('bad signature');
  const t = Math.floor(now / 1000);
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('wrong issuer');
  if (payload.aud !== projectId) throw new Error('wrong audience');
  if (!(payload.exp > t)) throw new Error('token expired');
  if (!(payload.iat <= t + 300)) throw new Error('token issued in the future');
  if (typeof payload.sub !== 'string' || !payload.sub) throw new Error('no user');
  return { uid: payload.sub, email: payload.email };
}

/**
 * Membership: the app stores each member at orgs/{oid}/users/{uid} with name, email and role.
 * Removing a member deletes that record, so the record existing means membership.
 * Returns {role} for a member, or {error} with the reason (so the user sees what is wrong).
 */
export async function membershipFor({ projectId, oid, uid, idToken, fetchFn = fetch }) {
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/orgs/${encodeURIComponent(oid)}/users/${encodeURIComponent(uid)}`;
  const res = await fetchFn(url, { headers: { authorization: `Bearer ${idToken}` } });
  if (res.status === 404) return { error: 'not a member' };
  if (res.status === 403) return { error: 'the security rules do not allow this check' };
  if (!res.ok) return { error: `membership check failed (${res.status})` };
  const doc = await res.json();
  const f = doc.fields || {};
  if (f.active && f.active.booleanValue === false) return { error: 'not a member' };
  return { role: f.role ? f.role.stringValue : '' };
}
