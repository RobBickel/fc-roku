// On-device E2E: launch -> home -> OK on the first tile -> first frame -> playhead advances -> Back -> home.
// Driven only by ECP remote keypresses (the TV's "Control by mobile apps" must not be Limited); asserts on
// SceneGraph node text and visibility from the debug server's node dump (port 8080), and on
// the QoE events the app prints, each validated against fc-contracts qoe-event.schema.json.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import Ajv from "ajv/dist/2020.js";
import { appAlive, console8085, crashLines, ecp, nodeHas, press, sgnodes, sideload, sleep } from "./roku.mjs";

const require = createRequire(import.meta.url);
const schema = JSON.parse(readFileSync(require.resolve("@fire-channel/contracts/schemas/qoe-event.schema.json"), "utf8"));
const validate = new Ajv({ strict: false }).compile(schema);
const home = JSON.parse(readFileSync("src/data/home.json", "utf8"));
const first = home.rails[0].titles[0];

const steps = [];
let log;
const step = async (name, fn) => {
  const t0 = Date.now();
  try {
    const detail = await fn();
    if (name !== "sideload and launch" && (!(await appAlive()) || crashLines(log.lines).length)) throw new Error("the app exited or crashed");
    steps.push({ name, ok: true, ms: Date.now() - t0, detail }); console.log(`ok   ${name}${detail ? `  (${detail})` : ""}`); }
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
const homeShowing = async () => {
  const t = await sgnodes();
  return nodeHas(t, "player", "visible", "false") && nodeHas(t, "focusedName", "text", first.name);
};
const qoe = (log) => log.lines.filter((l) => l.includes("[qoe] ")).map((l) => JSON.parse(l.slice(l.indexOf("[qoe] ") + 6)));
const position = async () => Number((await ecp("/query/media-player")).match(/<position>(\d+) ms<\/position>/)?.[1] ?? NaN);

log = console8085();
await log.ready;
// On connect the console replays the previous run's output; let it arrive before marking where this run starts.
await sleep(2000);
let failed = false;
try {
  let launchMark = 0;
  await step("sideload and launch", async () => { launchMark = log.lines.length; await sideload("build/app"); });
  await step(`home shows the first rail with "${first.name}"`, () =>
    until(homeShowing, 20_000, "home rendered"));
  // With fc-catalog running, the live catalog must replace the bundled one, and artwork must come from the service.
  const config = JSON.parse(readFileSync("src/data/config.json", "utf8"));
  const live = config.catalogUrl && (await fetch(config.catalogUrl.replace(config.devHost, "localhost")).then((r) => r.ok, () => false));
  if (live) await step("the home catalog comes from fc-catalog", async () => {
    await until(async () => log.lines.slice(launchMark).some((l) => l.includes("[catalog] from fc-catalog")), 15_000, "catalog from fc-catalog");
    return config.catalogUrl;
  });
  await step("the hero shows the focused title's backdrop", async () => {
    const want = live ? config.catalogUrl.replace(/home$/, first.artwork.backdrop) : `pkg:/data/${first.artwork.backdrop}`;
    await until(async () => nodeHas(await sgnodes(), "backdrop", "uri", want), 10_000, `backdrop ${want}`);
    return want;
  });
  await step("resting on the tile starts a muted preview in the hero", async () => {
    // Only output from this launch: the console replays recent lines from earlier runs on connect.
    await until(async () => log.lines.slice(launchMark).some((l) => l.includes(`[preview] playing ${first.id}`)), 15_000, "preview playing");
  });
  await step("OK stops the preview, then plays the title; first frame arrives", async () => {
    const mark = log.lines.length;
    await press("Select");
    // Only this press's output: the console replays earlier runs' lines on connect, first_frame included.
    const line = await until(async () => log.lines.slice(mark).find((l) => /\[qoe\] .*"first_frame"/.test(l)), 30_000, "first_frame");
    const after = log.lines.slice(mark);
    const stopped = after.findIndex((l) => l.includes("[preview] stopped"));
    const started = after.findIndex((l) => l.includes('"first_frame"'));
    if (stopped < 0 || stopped > started) throw new Error("preview was not stopped before the title's first frame");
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
    const back = log.lines.length;
    await press("Back");
    await until(async () => log.lines.slice(back).find((l) => /\[qoe\] .*"session_end".*"endReason":"back"|\[qoe\] .*"endReason":"back".*"session_end"/.test(l)), 10_000, "session_end(back)");
    await until(homeShowing, 10_000, "home visible again, focus on the same title");
  });
  await step("OK on the same tile again plays it again (a second session), and Back returns home", async () => {
    // Regression: the player ignored a second play of the same title, leaving a hidden empty player; the next Back exited the app.
    const mark = log.lines.length;
    await press("Select");
    const line = await until(async () => log.lines.slice(mark).find((l) => /\[qoe\] .*"first_frame"/.test(l)), 30_000, "second first_frame");
    await sleep(2_000);
    await press("Back");
    await until(homeShowing, 10_000, "home visible again after the replay");
    return `TTFF ${JSON.parse(line.slice(line.indexOf("{"))).startupMs} ms`;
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
