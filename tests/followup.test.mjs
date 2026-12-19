import test from "node:test";
import assert from "node:assert/strict";
import { extractStep, smsBody, runDueCallbacks } from "../src/followup.js";
import { addCallback, listCallbacks, dueCallbacks, updateCallback } from "../src/store.js";
import { buildCallbackSystemPrompt, buildCallbackOpeningLine } from "../src/persona.js";
import { buildTwiml } from "../src/twiml.js";
import fs from "node:fs";

// isolate the store file per test run
process.chdir(fs.mkdtempSync("/tmp/cffy-test-"));

test("extractStep pulls the weekly action and rejects junk", async () => {
  const fakeChat = async () => "text one exchange you trust";
  const step = await extractStep({
    goal: "get fit",
    transcript: [
      { who: "caller", text: "I want to get in shape" },
      { who: "future-self", text: "This week: text one exchange you trust. Do it today." },
    ],
    chat: fakeChat,
  });
  assert.equal(step, "text one exchange you trust");

  const none = await extractStep({ goal: "x", transcript: [], chat: async () => "none" });
  assert.equal(none, null);
  const tooLong = await extractStep({ goal: "x", transcript: [], chat: async () => "y".repeat(200) });
  assert.equal(tooLong, null);
});

test("smsBody includes the step and the callback promise", () => {
  const withCb = smsBody({ name: "Des", step: "run twice", callbackOn: true });
  assert.match(withCb, /run twice/);
  assert.match(withCb, /7 days/);
  const noCb = smsBody({ name: "Des", step: "run twice", callbackOn: false });
  assert.ok(!/7 days/.test(noCb));
});

test("callback store: add, due filtering, updates", () => {
  const id = addCallback({
    phone: "+2348000000000",
    name: "Des",
    goal: "ship it",
    step: "open the laptop",
    createdAt: new Date().toISOString(),
    dueAt: new Date(Date.now() - 1000).toISOString(), // already due
  });
  assert.ok(id);
  assert.equal(dueCallbacks().length, 1);
  const future = addCallback({
    phone: "+2348000000000",
    name: "Des",
    goal: "g",
    step: "s",
    createdAt: new Date().toISOString(),
    dueAt: new Date(Date.now() + 86400_000).toISOString(),
  });
  assert.equal(dueCallbacks().length, 1, "future callback not yet due");
  updateCallback(id, { status: "done" });
  assert.equal(dueCallbacks().length, 0);
  assert.equal(listCallbacks().length, 2);
  updateCallback(future, { status: "done" });
});

test("runDueCallbacks places due calls, retries failures, gives up after maxAttempts", async () => {
  const okId = addCallback({
    phone: "+2341", name: "A", goal: "g", step: "s",
    createdAt: new Date().toISOString(), dueAt: new Date(Date.now() - 1000).toISOString(),
  });
  const failId = addCallback({
    phone: "+2342", name: "B", goal: "g", step: "s",
    createdAt: new Date().toISOString(), dueAt: new Date(Date.now() - 1000).toISOString(),
  });
  const placed = [];
  const results = await runDueCallbacks({
    placeCall: async (cb) => {
      placed.push(cb.id);
      if (cb.id === failId) throw new Error("carrier busy");
    },
    log: { info() {}, warn() {} },
    maxAttempts: 1,
  });
  assert.deepEqual(placed.sort(), [failId, okId].sort());
  const okRow = listCallbacks().find((c) => c.id === okId);
  const failRow = listCallbacks().find((c) => c.id === failId);
  assert.equal(okRow.status, "done");
  assert.equal(failRow.status, "failed"); // maxAttempts=1
  assert.equal(results.length, 2);
});

test("callback persona references the step and stays in character", () => {
  const sys = buildCallbackSystemPrompt({ name: "Des", goal: "run a marathon", step: "buy running shoes", highlights: "scared of failing" });
  assert.match(sys, /buy running shoes/);
  assert.match(sys, /SECOND call/);
  assert.match(sys, /scared of failing/);
  const opening = buildCallbackOpeningLine({ name: "Des", step: "buy running shoes" });
  assert.match(opening, /did you do it/i);
  assert.match(opening, /running shoes/i);
});

test("twiml in callback mode carries mode/step/phone parameters", () => {
  const xml = buildTwiml({
    wsUrl: "wss://example.com/relay",
    name: "Des",
    goal: "run",
    mode: "callback",
    step: "buy shoes",
    phone: "+2348012345678",
    highlights: "nervous",
  });
  assert.match(xml, /name="mode" value="callback"/);
  assert.match(xml, /name="step" value="buy shoes"/);
  assert.match(xml, /name="phone" value="\+2348012345678"/);
  assert.match(xml, /did you do it/i);
  const first = buildTwiml({ wsUrl: "wss://x", name: "D", goal: "g", phone: "+2341", cb: "1" });
  assert.match(first, /name="cb" value="1"/);
  assert.ok(!/name="mode"/.test(first));
});
