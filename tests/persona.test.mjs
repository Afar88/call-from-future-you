import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSystemPrompt, buildOpeningLine } from "../src/persona.js";

test("system prompt never breaks character and stays short", () => {
  const p = buildSystemPrompt({ name: "Destiny", goal: "become a software engineer" });
  assert.match(p, /never break character/i);
  assert.match(p, /under 45 words/i);
  assert.match(p, /Destiny/);
  assert.match(p, /become a software engineer/);
  assert.match(p, /THIS WEEK/);
});

test("opening line is personal and spoken-style", () => {
  const line = buildOpeningLine({ name: "Destiny", goal: "run a marathon" });
  assert.match(line, /Destiny/);
  assert.match(line, /ten years/i);
  assert.ok(!line.includes("*"), "no markdown in spoken text");
});

test("inputs are length-capped", () => {
  const p = buildSystemPrompt({ name: "x".repeat(500), goal: "y".repeat(1000) });
  assert.ok(p.length < 4000);
});
