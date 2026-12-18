// On-device E2E for series (architecture §6.1c), against the local fc-catalog:
//   a series tile opens its screen; OK plays; an episode that plays to its end counts down to the next, across a
//   season boundary; episode and series deep links play on arrival; a scheduled episode isn't listed; Back unwinds.
// Test series "e2e-shorts" (60 s public clips) and a "Series" rail are published through the admin API first.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { appAlive, console8085, crashLines, ecp, nodeHas, press, sgnodes, sideload, sleep } from "./roku.mjs";

const admin = process.env.FC_CATALOG_ADMIN ?? "http://localhost:8097";
const token = process.env.FC_CATALOG_ADMIN_TOKEN ?? "dev-only-admin-token-change-me-0123456789";
const call = async (method, path, body) => {
  const r = await fetch(`${admin}${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  return { status: r.status, json: r.headers.get("content-type")?.includes("json") ? await r.json() : null };
};
async function publish(t, upTo = "published") {
  const put = await call("PUT", `/admin/v1/titles/${t.id}`, t);
  if (put.status !== 200) throw new Error(`${t.id}: PUT ${put.status} ${JSON.stringify(put.json)}`);
  for (const to of ["processing", "in_review", "approved", "published"]) {
    const cur = (await call("GET", `/admin/v1/titles/${t.id}`)).json.status;
    if (cur === upTo || cur === "published") break;
    await call("POST", `/admin/v1/titles/${t.id}/transitions`, { to, reason: "on-device series E2E" });
  }
}
const base = { synopsis: "A 60-second test clip.", year: 2016, durationSec: 60, accent: "#2b6f8c" };
const hls = { url: "https://storage.googleapis.com/shaka-demo-assets/angel-one-hls/hls.m3u8", format: "hls" };
const dash = { url: "https://storage.googleapis.com/shaka-demo-assets/angel-one/dash.mpd", format: "dash" };
const art = (id) => ({ thumbnail: `artwork/${id}/thumb.jpg`, backdrop: `artwork/${id}/backdrop.jpg` });
const ep = (s, n, name, stream, extra = {}) => ({ ...base, id: `e2e-shorts-s${s}e${n}`, name, type: "episode", seriesId: "e2e-shorts", season: s, episode: n, stream,
  artwork: art(stream === hls ? "angel-one-hls" : "angel-one-dash"), ...extra });

await publish({ ...base, id: "e2e-shorts", name: "E2E Shorts", synopsis: "Test series for the on-device series E2E.", type: "series", genres: ["Test"], artwork: art("angel-one-hls") });
await publish(ep(1, 1, "First", hls)); await publish(ep(1, 2, "Second", dash)); await publish(ep(2, 1, "Next Season", hls));
await publish(ep(1, 3, "Not Yet", hls, { availableFrom: "2030-01-01T00:00:00Z" })); // scheduled: never listed
// Make sure the Series rail holds the test series, without touching anything else on it (it's a real rail on a
// developer's catalog: replacing it once dropped a series someone was watching).
const rails = (await call("GET", "/admin/v1/rails")).json;
const series = rails.find((r) => r.id === "series");
if (!series) rails.push({ id: "series", name: "Series", kind: "editorial", titleIds: ["e2e-shorts"], ranking: "editorial" });
else if (!series.titleIds.includes("e2e-shorts")) series.titleIds.push("e2e-shorts");
await call("PUT", "/admin/v1/rails", rails);

const steps = [];
let log, mark = 0, runStart = 0; // runStart: lines before it are the console replaying earlier runs
const since = () => log.lines.slice(mark);
const step = async (name, fn) => {
  const t0 = Date.now();
  try {
    const detail = await fn();
    if (!(await appAlive()) || crashLines(log.lines.slice(runStart)).length) throw new Error("the app exited or crashed");
    steps.push({ name, ok: true, ms: Date.now() - t0, detail }); console.log(`ok   ${name}${detail ? `  (${detail})` : ""}`);
  } catch (e) { steps.push({ name, ok: false, ms: Date.now() - t0, error: e.message }); console.log(`FAIL ${name}: ${e.message}`); throw e; }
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
const logged = (re, ms, what) => until(async () => since().find((l) => re.test(l)), ms, what);
const firstFrame = async (id, ms = 30_000) => {
  const l = await logged(new RegExp(`\\[qoe\\] .*"first_frame".*"titleId":"${id}"|\\[qoe\\] .*"titleId":"${id}".*"first_frame"`), ms, `first_frame ${id}`);
  return JSON.parse(l.slice(l.indexOf("{"))).startupMs;
};
// The node dump omits visible="true" (the default) and prints only visible="false".
const visible = async (id) => { const line = (await sgnodes()).split("\n").find((l) => l.includes(`name="${id}"`)); return !!line && !line.includes('visible="false"'); };
const launch = (params) => ecp(`/launch/dev?${new URLSearchParams(params)}`, "POST");

log = console8085();
await log.ready;
// On connect the console replays the previous run's output; let it arrive before marking where this run starts.
await sleep(2000);
let failed = false;
try {
  await step("sideload and launch; the Series rail is on home", async () => {
    runStart = mark = log.lines.length; await sideload("build/app");
    await until(appAlive, 20_000, "the channel in the foreground after sideload");
    await logged(/\[catalog\] from fc-catalog/, 20_000, "catalog from fc-catalog");
  });
  await step("the series tile shows the series in the hero, and OK opens its screen", async () => {
    for (let i = 0; i < 8 && !nodeHas(await sgnodes(), "focusedName", "text", "E2E Shorts"); i++) { await press("Down"); await sleep(700); }
    if (!nodeHas(await sgnodes(), "focusedName", "text", "E2E Shorts")) throw new Error("no E2E Shorts tile on home");
    if (!(await sgnodes()).includes("Series  ·  2 seasons  ·  3 episodes")) throw new Error("hero meta is not the series summary");
    mark = log.lines.length;
    await press("Select");
    await until(() => visible("series"), 10_000, "series screen visible");
    const line = await logged(/\[series\] e2e-shorts Season 1: \d+ episodes/, 15_000, "season 1 loaded");
    if (!line.includes(": 2 episodes")) throw new Error(`season 1 should list 2 released episodes (E3 is scheduled): ${line}`);
    return "Season 1: 2 episodes (the scheduled E3 isn't listed)";
  });
  await step("OK on the focused episode plays S1 E1", async () => {
    mark = log.lines.length;
    await press("Select");
    return `TTFF ${await firstFrame("e2e-shorts-s1e1")} ms`;
  });
  await step("Back returns to the series screen", async () => {
    await press("Back");
    await until(() => visible("series"), 10_000, "series screen again");
  });
  await step("Back again returns home", async () => {
    await press("Back");
    await until(async () => (await visible("home")) && !(await visible("series")), 10_000, "home");
  });
  await step("episode deep link: S1 E2 plays on arrival", async () => {
    mark = log.lines.length;
    await launch({ contentId: "e2e-shorts-s1e2", mediaType: "episode" });
    await logged(/\[launch\] deep link episode e2e-shorts-s1e2/, 15_000, "deep link handled");
    return `TTFF ${await firstFrame("e2e-shorts-s1e2")} ms`;
  });
  await step("when S1 E2 ends, up next crosses into season 2 and counts down", async () => {
    await logged(/\[qoe\] .*"endReason":"completed"/, 120_000, "S1 E2 completed");
    await logged(/\[series\] up next e2e-shorts-s2e1/, 20_000, "up next S2 E1");
    if (!(await visible("upNext"))) throw new Error("up-next card not visible");
  });
  await step("the countdown plays S2 E1 without a key press", async () => `TTFF ${await firstFrame("e2e-shorts-s2e1", 30_000)} ms`);
  await step("when the last released episode ends, nothing is up next", async () => {
    await logged(/\[series\] e2e-shorts-s2e1 finished; nothing up next/, 120_000, "nothing up next");
    await until(() => visible("series"), 10_000, "series screen after the last episode");
  });
  await step("series deep link when caught up: opens the series on the latest episode, without playing", async () => {
    mark = log.lines.length;
    await launch({ contentId: "e2e-shorts", mediaType: "series" });
    await logged(/\[series\] e2e-shorts: caught_up e2e-shorts-s2e1/, 20_000, "caught up");
    await logged(/\[series\] e2e-shorts Season 2: 1 episodes/, 10_000, "season 2 shown");
    await sleep(2000);
    if (since().some((l) => l.includes("[series] play"))) throw new Error("it played something");
  });
  await step("OK plays the focused episode again if the viewer wants it", async () => {
    mark = log.lines.length;
    await press("Select");
    return `TTFF ${await firstFrame("e2e-shorts-s2e1")} ms`;
  });
  await step("Back from playback, then Back, unwind to home", async () => {
    await press("Back"); await until(() => visible("series"), 10_000, "series screen");
    await press("Back"); await until(() => visible("home"), 10_000, "home");
  });
} catch { failed = true; } finally {
  log.close();
  mkdirSync("reports", { recursive: true });
  writeFileSync("reports/e2e-series.json", JSON.stringify({ device: process.env.ROKU_HOST ?? "192.168.68.57", steps }, null, 2));
  writeFileSync("reports/e2e-series-console.log", log.lines.join("\n"));
}
process.exit(failed ? 1 : 0);
