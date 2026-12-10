import { test } from "node:test";
import assert from "node:assert/strict";
import { computeSignature, isValidSignature, createVoiceToken } from "../src/twilioApi.js";
import { validPhone, buildTwiml } from "../src/twiml.js";

test("signature round-trips", () => {
  const sig = computeSignature("tok", "https://x.example/twiml", { CallSid: "CA1", From: "+1" });
  assert.ok(isValidSignature({ authToken: "tok", signature: sig, url: "https://x.example/twiml", params: { CallSid: "CA1", From: "+1" } }));
  assert.ok(!isValidSignature({ authToken: "tok", signature: sig, url: "https://evil.example/twiml", params: { CallSid: "CA1", From: "+1" } }));
});

test("voice token is a signed JWT with voice grant", () => {
  const t = createVoiceToken({ accountSid: "ACx", apiKeySid: "SKx", apiKeySecret: "secret", appSid: "APx", identity: "web-1" });
  const [h, p, s] = t.split(".");
  assert.ok(h && p && s);
  const payload = JSON.parse(Buffer.from(p.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString());
  assert.equal(payload.iss, "SKx");
  assert.equal(payload.grants.voice.outgoing.application_sid, "APx");
  assert.ok(payload.exp - payload.iat <= 900);
});

test("phone validation needs international format", () => {
  assert.ok(validPhone("+2348012345678"));
  assert.ok(validPhone("+14155552671"));
  assert.ok(!validPhone("08012345678"));
  assert.ok(!validPhone("+"));
  assert.ok(!validPhone(""));
});

test("twiml wires relay with persona parameters and escapes input", () => {
  const xml = buildTwiml({ wsUrl: "wss://x/relay", name: 'De"<st', goal: "be & be" });
  assert.match(xml, /ConversationRelay url="wss:\/\/x\/relay"/);
  assert.match(xml, /<Parameter name="name" value="De&quot;&lt;st"\/>/);
  assert.match(xml, /be &amp; be/);
  assert.match(xml, /welcomeGreeting=/);
});
