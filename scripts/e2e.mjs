// On-device E2E: launch -> home -> OK on the first tile -> first frame -> playhead advances -> Back -> home.
// Driven only by ECP remote keypresses; asserts on SceneGraph node text and focus from /query/app-ui and on
// the QoE events the app prints, each validated against fc-contracts qoe-event.schema.json.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import Ajv from "ajv/dist/2020.js";
import { console8085, ecp, press, sideload, sleep } from "./roku.mjs";

const require = createRequire(import.meta.url);
const schema = JSON.parse(readFileSync(require.resolve("@fire-channel/contracts/schemas/qoe-event.schema.json"), "utf8"));
const validate = new Ajv({ strict: false }).compile(schema);
const home = JSON.parse(readFileSync("src/data/home.json", "utf8"));
const first = home.rails[0].titles[0];

const steps = [];
const step = async (name, fn) => {
  const t0 = Date.now();
  try { const detail = await fn(); steps.push({ name, ok: true, ms: Date.now() - t0, detail }); console.log(`ok   ${name}${detail ? `  (${detail})` : ""}`); }
  catch (e) { steps.push({ name, ok: false, ms: Date.now() - t0, error: e.message }); console.log(`FAIL ${name}: ${e.message}`); throw e; }
};
async function until(fn, ms, what) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn().catch(() => undefined);
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out after ${ms} ms: ${what}`);
    await sleep(500);
  }
}
const appUi = () => ecp("/query/app-ui");
const qoe = (log) => log.lines.filter((l) => l.includes("[qoe] ")).map((l) => JSON.parse(l.slice(l.indexOf("[qoe] ") + 6)));
const position = async () => Number((await ecp("/query/media-player")).match(/<position>(\d+) ms<\/position>/)?.[1] ?? NaN);

const log = console8085();
await log.ready;
let failed = false;
try {
  await step("sideload and launch", async () => { await sideload("build/app"); });
  await step(`home shows the first rail with "${first.name}"`, () =>
    until(async () => { const ui = await appUi(); return ui.includes(`text="${first.name}"`) && /<PlayerView[^>]*visible="false"/.test(ui); }, 20_000, "home rendered"));
  await step("OK plays the focused title; first frame arrives", async () => {
    await press("Select");
    const line = await log.waitFor(/\[qoe\] .*"first_frame"/, 30_000, "first_frame");
    return `TTFF ${JSON.parse(line.slice(line.indexOf("{"))).startupMs} ms`;
  });
  await step("playhead advances", async () => {
    const a = await until(async () => { const p = await position(); return p > 0 && p; }, 15_000, "position > 0");
    await sleep(5_000);
    const b = await position();
    if (!(b > a)) throw new Error(`position did not advance: ${a} -> ${b} ms`);
    return `${a} -> ${b} ms`;
  });
  await step("Back ends the session with reason back and returns to home", async () => {
    await press("Back");
    await log.waitFor(/\[qoe\] .*"session_end".*"endReason":"back"|\[qoe\] .*"endReason":"back".*"session_end"/, 10_000, "session_end(back)");
    await until(async () => /<PlayerView[^>]*visible="false"/.test(await appUi()) && (await appUi()).includes(`text="${first.name}"`), 10_000, "home visible again");
  });
  await step("every QoE event satisfies the shared contract", async () => {
    const events = qoe(log);
    const bad = events.filter((e) => !validate(e));
    if (bad.length) throw new Error(`${bad.length} invalid: ${JSON.stringify(bad[0])}`);
    const types = events.map((e) => e.type);
    for (const t of ["session_start", "first_frame", "session_end"]) if (!types.includes(t)) throw new Error(`missing ${t}`);
    return `${events.length} events: ${[...new Set(types)].join(", ")}`;
  });
} catch { failed = true; } finally {
  log.close();
  mkdirSync("reports", { recursive: true });
  writeFileSync("reports/e2e.json", JSON.stringify({ device: process.env.ROKU_HOST ?? "192.168.68.57", title: first.id, steps, qoe: qoe(log) }, null, 2));
  writeFileSync("reports/e2e-console.log", log.lines.join("\n"));
}
process.exit(failed ? 1 : 0);
