// Twilio REST + security helpers, plain fetch — no SDK dependency.
import crypto from "node:crypto";

export function computeSignature(authToken, url, params = {}) {
  const data = Object.keys(params).sort().reduce((acc, k) => acc + k + params[k], url);
  return crypto.createHmac("sha1", authToken).update(Buffer.from(data, "utf-8")).digest("base64");
}

export function isValidSignature({ authToken, signature, url, params }) {
  if (!authToken || !signature) return false;
  const expected = computeSignature(authToken, url, params);
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function createOutboundCall({ accountSid, authToken, from, to, twimlUrl, statusCallback }) {
  const body = new URLSearchParams({ To: to, From: from, Url: twimlUrl });
  if (statusCallback) {
    body.set("StatusCallback", statusCallback);
    body.set("StatusCallbackEvent", "initiated ringing answered completed");
  }
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Calls.json`, {
    method: "POST",
    headers: {
      authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body,
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw Object.assign(new Error(data.message || `Twilio error ${res.status}`), { twilioCode: data.code, status: res.status });
  }
  return data;
}

// Voice SDK access token (JWT) for browser calling.
const b64url = (buf) => Buffer.from(buf).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

export function createVoiceToken({ accountSid, apiKeySid, apiKeySecret, appSid, identity, ttl = 900, now = Math.floor(Date.now() / 1000) }) {
  const header = { alg: "HS256", typ: "JWT", cty: "twilio-fpa;v=1" };
  const payload = {
    jti: `${apiKeySid}-${now}`,
    iss: apiKeySid,
    sub: accountSid,
    iat: now,
    exp: now + ttl,
    grants: { identity, voice: { outgoing: { application_sid: appSid } } },
  };
  const data = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const sig = crypto.createHmac("sha256", apiKeySecret).update(data).digest();
  return `${data}.${b64url(sig)}`;
}
