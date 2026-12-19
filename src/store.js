// Tiny JSON-file store for scheduled callbacks. Zero dependencies — the volume here is
// dozens of rows, not millions. Writes are atomic (tmp file + rename) so a crash mid-write
// can't corrupt the schedule. data/ is gitignored: it holds phone numbers and call notes.
import fs from "node:fs";
import path from "node:path";

const DATA_DIR = path.join(process.cwd(), "data");
const FILE = path.join(DATA_DIR, "store.json");

function readAll() {
  try {
    return JSON.parse(fs.readFileSync(FILE, "utf-8"));
  } catch {
    return { callbacks: [] };
  }
}

function writeAll(state) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, FILE);
}

export function addCallback(entry) {
  const state = readAll();
  const id = Math.random().toString(36).slice(2, 10);
  state.callbacks.push({ id, status: "pending", attempts: 0, ...entry });
  writeAll(state);
  return id;
}

export function dueCallbacks(now = Date.now()) {
  return readAll().callbacks.filter((c) => c.status === "pending" && new Date(c.dueAt).getTime() <= now);
}

export function updateCallback(id, patch) {
  const state = readAll();
  const c = state.callbacks.find((x) => x.id === id);
  if (!c) return;
  Object.assign(c, patch);
  writeAll(state);
}

export function listCallbacks() {
  return readAll().callbacks;
}
