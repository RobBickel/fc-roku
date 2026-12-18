// On-device E2E for watch progress (architecture §6.1c, decision 005), against local fc-catalog and fc-progress:
// play, Back, the hero offers to resume, OK resumes at the saved point, * starts over; a half-watched episode is where
// its series opens. Positions come from ECP's media-player query; app logs say what was saved and resumed.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { appAlive, console8085, crashLines, ecp, press, sgnodes, sideload, sleep } from "./roku.mjs";

const home = JSON.parse(readFileSync("src/data/home.json", "utf8"));
const first = home.rails[0].titles[0];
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
  for (;;) { const v = await fn().catch(() => undefined); if (v) return v; if (Date.now() > end) throw new Error(`timed out after ${ms} ms: ${what}`); await sleep(500); }
}
const logged = (re, ms, what) => until(async () => since().find((l) => re.test(l)), ms, what);
const position = async () => Number((await ecp("/query/media-player")).match(/<position>(\d+) ms/)?.[1] ?? NaN) / 1000;
const firstFrame = (id) => logged(new RegExp(`"first_frame".*"titleId":"${id}"|"titleId":"${id}".*"first_frame"`), 30_000, `first_frame ${id}`);
const visible = async (id) => { const l = (await sgnodes()).split("\n").find((x) => x.includes(`name="${id}"`)); return !!l && !l.includes('visible="false"'); };
const launch = (params) => ecp(`/launch/dev?${new URLSearchParams(params)}`, "POST");

log = console8085();
await log.ready;
// On connect the console replays the previous run's output; let it arrive before marking where this run starts.
await sleep(2000);
let failed = false, saved = 0;
try {
  await step("sideload and launch; the device has a progress token", async () => {
    runStart = mark = log.lines.length; await sideload("build/app");
    await until(appAlive, 20_000, "channel in the foreground");
    await logged(/\[catalog\] from fc-catalog/, 20_000, "catalog");
    await sleep(3000);
    if (since().some((l) => l.includes("[progress] device registration failed"))) throw new Error("registration failed");
  });
  await step(`OK plays "${first.name}"; after 35 s a position has been saved`, async () => {
    mark = log.lines.length;
    await press("Select"); await firstFrame(first.id);
    await logged(new RegExp(`\\[progress\\] save ${first.id} at \\d+`), 45_000, "a heartbeat save");
  });
  await step("Back saves the exit point", async () => {
    mark = log.lines.length;
    await press("Back");
    const l = await logged(new RegExp(`\\[progress\\] save ${first.id} at (\\d+)`), 10_000, "save on exit");
    saved = Number(l.match(/at (\d+)/)[1]);
    return `${saved} s`;
  });
  await step("the hero offers to resume", async () => {
    await until(async () => (await sgnodes()).includes("Resume from"), 10_000, "Resume from in the hero meta");
  });
  await step("OK resumes at the saved point", async () => {
    mark = log.lines.length;
    await press("Select");
    const l = await logged(new RegExp(`\\[progress\\] resumed ${first.id} at (\\d+)`), 30_000, "resumed");
    const at = Number(l.match(/at (\d+)/)[1]);
    if (Math.abs(at - saved) > 1) throw new Error(`resumed at ${at}, saved ${saved}`);
    const p = await until(async () => { const v = await position(); return v > 0 && v; }, 10_000, "position");
    // Roku starts at the beginning of the segment that holds the resume point: up to one segment early
    // (10 s on this HLS test stream; 3-6.5 s on titles from our ingest), never later.
    if (p < saved - 11 || p > saved + 3) throw new Error(`playing at ${p} s, expected ${saved} s or up to one segment before`);
    if (!(await visible("resumeHint"))) throw new Error("no resume hint");
    return `saved ${saved} s, playing at ${p.toFixed(1)} s (${(saved - p).toFixed(1)} s earlier: segment start)`;
  });
  await step("the saved point reached fc-progress (a fresh app run resumes it too)", async () => {
    mark = log.lines.length;
    await press("Back");
    await logged(new RegExp(`\\[progress\\] save ${first.id} at \\d+`), 10_000, "exit save");
    await sleep(1500);
    if (since().some((l) => l.includes("[progress] save failed"))) throw new Error("fc-progress rejected a save");
    // Home exits the channel; launching again is a fresh process with nothing in memory.
    await press("Home");
    await until(async () => !(await appAlive()), 15_000, "channel exited");
    mark = log.lines.length;
    await launch({});
    await until(appAlive, 15_000, "relaunched");
    await until(async () => (await sgnodes()).includes("Resume from"), 20_000, "Resume from after a relaunch (from the service, not memory)");
  });
  await step("* on the tile plays it from the beginning", async () => {
    mark = log.lines.length;
    await press("Info");
    await logged(/\[progress\] start over/, 5_000, "start over");
    await firstFrame(first.id);
    const p = await until(async () => { const v = await position(); return v > 0 && v; }, 10_000, "position");
    if (p > 12) throw new Error(`playing at ${p} s`);
    return `${p.toFixed(1)} s`;
  });
  await step("Back to home", async () => { await press("Back"); await until(() => visible("home"), 10_000, "home"); });
  await step("half-watch a series episode (episode deep link, 35 s, Back)", async () => {
    mark = log.lines.length;
    await launch({ contentId: "e2e-shorts-s1e1", mediaType: "episode" });
    await firstFrame("e2e-shorts-s1e1");
    await logged(/\[progress\] save e2e-shorts-s1e1 at \d+/, 45_000, "heartbeat save");
    await press("Back");
    const l = await logged(/\[progress\] save e2e-shorts-s1e1 at (\d+)/, 10_000, "exit save"); // last one wins
    await sleep(1000); await press("Back"); await until(() => visible("home"), 10_000, "home");
    return since().filter((x) => x.includes("[progress] save e2e-shorts-s1e1")).at(-1);
  });
  await step("a series deep link opens where the viewer is: resumes that episode", async () => {
    mark = log.lines.length;
    await launch({ contentId: "e2e-shorts", mediaType: "series" });
    await logged(/\[series\] e2e-shorts: resume e2e-shorts-s1e1/, 15_000, "next = resume s1e1");
    const l = await logged(/\[progress\] resumed e2e-shorts-s1e1 at (\d+)/, 30_000, "resumed");
    return l.trim();
  });
  await step("Back, Back to home", async () => {
    await press("Back"); await until(() => visible("series"), 10_000, "series"); await press("Back"); await until(() => visible("home"), 10_000, "home");
  });
  await step("the progress token never appears in the console", async () => {
    if (log.lines.some((l) => /v1\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{20,}/.test(l))) throw new Error("a token was printed");
  });
} catch { failed = true; } finally {
  log.close();
  mkdirSync("reports", { recursive: true });
  writeFileSync("reports/e2e-progress.json", JSON.stringify({ device: process.env.ROKU_HOST ?? "192.168.68.57", steps }, null, 2));
  writeFileSync("reports/e2e-progress-console.log", log.lines.join("\n"));
}
process.exit(failed ? 1 : 0);
