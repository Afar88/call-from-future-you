import { test } from "node:test";
import assert from "node:assert/strict";
import { trimHistory } from "../src/llm.js";

test("trimHistory keeps system prompt and caps length", () => {
  const msgs = [{ role: "system", content: "sys" }];
  for (let i = 0; i < 30; i++) msgs.push({ role: "user", content: `u${i}` });
  const out = trimHistory(msgs, 6);
  assert.equal(out[0].content, "sys");
  assert.equal(out.length, 7);
  assert.equal(out.at(-1).content, "u29");
});
