// Single-password auth with an HMAC-signed session cookie (no database table needed)
const enc = new TextEncoder();

function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function hmac(secret, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data))));
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

// Compare HMACs of both values so the comparison takes the same time whatever the input length
export async function checkPassword(secret, input, expected) {
  return safeEqual(await hmac(secret, String(input)), await hmac(secret, String(expected)));
}

export async function createToken(secret, ttlSec) {
  const payload = `v1.${Math.floor(Date.now() / 1000) + ttlSec}`;
  return `${payload}.${await hmac(secret, payload)}`;
}

export async function verifyToken(secret, token) {
  if (!token) return false;
  const i = token.lastIndexOf('.');
  if (i < 0) return false;
  const payload = token.slice(0, i);
  const exp = Number(payload.split('.')[1]);
  if (!exp || exp < Date.now() / 1000) return false;
  return safeEqual(token.slice(i + 1), await hmac(secret, payload));
}

export function getCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}
