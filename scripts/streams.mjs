// On-device stream matrix: plays each stream on the Roku by deep link, then reports TTFF, rebuffers, bitrate
// switches, errors and (for streams served by the local stream host) which renditions, CDNs and CMCD keys the
// TV actually requested. Local fixture streams are the deterministic cases; public catalog titles are a
// compatibility check against third-party hosts and can fail for reasons outside this repo.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { appAlive, console8085, crashLines, ecp, press, sideload, sleep } from "./roku.mjs";
import { startStreamHost } from "./stream-host.mjs";

const home = JSON.parse(readFileSync("src/data/home.json", "utf8"));
const only = process.argv.slice(2);

// fc-packager output in build/streams/<title>/ (git-ignored; may be private test media) plays through the real
// fcpack.steering service on 8095, health-checking the two CDN ports, instead of the stream host's stub.
const PACKAGED = ["recap"].filter((t) => existsSync(`build/streams/${t}/manifest.mpd`));
const realSteering = PACKAGED.length > 0 && existsSync("../fc-packager/fcpack/steering.py");
const host = startStreamHost({ steering: !realSteering });
await host.ready;
const steer = realSteering
  ? spawn("python3", ["-m", "fcpack.steering", "8095", "cdn-a=http://localhost:8093/health", "cdn-b=http://localhost:8094/health"], { cwd: "../fc-packager", stdio: "ignore" })
  : null;

// fc-qoe-ingest: the same URL the app was built with (src/data/config.json). Sessions are compared before and after.
const qoeUrl = JSON.parse(readFileSync("src/data/config.json", "utf8")).qoeUrl;
const reportUrl = qoeUrl.replace(/\/v1\/events$/, "/v1/reports/qoe");
const rokuSessions = async () => { try { const rows = await (await fetch(reportUrl)).json(); return rows.find((r) => r.platform === "roku") ?? { sessions: 0 }; } catch { return null; } };
const ingestBefore = await rokuSessions();
const local = (id, p, format, playSec) => ({ id, local: true, params: { contentId: id, mediaType: "movie", streamUrl: `${host.origin}${p}`, streamFormat: format }, playSec });
const cases = [
  local("e2e-ladder-dash", "/ladder/manifest.mpd", "dash", 30),
  local("e2e-ladder-hls", "/ladder/master.m3u8", "hls", 30),
  local("e2e-fixture-hls-ts", "/hls/fixture.m3u8", "hls", 10),
  ...PACKAGED.flatMap((t) => [
    { ...local(t, `/${t}/manifest.mpd`, "dash", 30), packaged: true },
    // cdn-a answers 503 from the start; the real steering service marks it unhealthy within its 5 s check.
    { ...local(t, `/${t}/manifest.mpd`, "dash", 30), packaged: true, label: "cdn-a-down", failPorts: [8093], settleMs: 6000 },
  ]),
  ...home.rails.flatMap((r) => r.titles).map((t) => ({
    id: t.id, local: t.stream.url.startsWith(host.origin), params: { contentId: t.id, mediaType: "movie" }, playSec: 15,
  })),
  // Widevine through fc-drm-server (entitlement, lease, renew, release), license from Google's test proxy. Runs when
  // the DRM server answers on this machine.
  ...(await fetch(`http://${host.devHost}:8090/health`).then((r) => r.ok, () => false)
    ? [
      // Our own clip, encrypted with a key from Google's Widevine test key server (fc-drm-server scripts/widevine.py).
      ...(existsSync("build/streams/wv-test/manifest.mpd") ? [{ ...local("fc-widevine-test", "/wv-test/manifest.mpd", "dash", 20), drmServer: true,
        params: { contentId: "fc-widevine-test", mediaType: "movie", streamUrl: `${host.origin}/wv-test/manifest.mpd`, streamFormat: "dash",
          drm: "widevine", licenseUrl: `http://${host.devHost}:8090/v1/license/widevine` } }] : []),
      { id: "angel-one-widevine", label: "widevine-via-fc-drm-server", local: false, drmServer: true, playSec: 25, params: {
        contentId: "angel-one-widevine", mediaType: "movie", streamUrl: "https://storage.googleapis.com/shaka-demo-assets/angel-one-widevine/dash.mpd",
        streamFormat: "dash", drm: "widevine", licenseUrl: `http://${host.devHost}:8090/v1/license/widevine` } }]
    : []),
  // Multi-CDN failover (architecture §1.3): cdn-a answers 503, so segments must come from cdn-b.
  ...home.rails.flatMap((r) => r.titles).filter((t) => t.id === "frog-prince-ladder").map((t) => ({
    id: t.id, label: "cdn-a-down", local: true, failPorts: [8093], params: { contentId: t.id, mediaType: "movie" }, playSec: 15,
  })),
].filter((c) => !only.length || only.includes(c.id) || only.includes(`${c.id}:${c.label}`));

const log = console8085();
await log.ready;
const events = (from) => log.lines.slice(from).filter((l) => l.includes("[qoe] ")).map((l) => JSON.parse(l.slice(l.indexOf("{"))));
async function waitEvent(from, pred, ms) {
  const end = Date.now() + ms;
  for (;;) {
    const e = events(from).find(pred);
    if (e) return e;
    if (Date.now() > end) return null;
    await sleep(250);
  }
}
const rendition = (p) => p.match(/seg-(\d+)-|chunk-stream(\d+)-/)?.slice(1).find(Boolean) ?? (p.endsWith(".ts") ? "ts" : null);

console.log("installing the app");
await sideload("build/app");
await sleep(5000);
const results = [];
for (const c of cases) {
  const mark = log.lines.length;
  const hostMark = host.log.length;
  const name = c.label ? `${c.id} (${c.label})` : c.id;
  process.stdout.write(`${name.padEnd(34)} `);
  host.failPorts.splice(0, host.failPorts.length, ...(c.failPorts ?? []));
  if (c.settleMs) await sleep(c.settleMs);
  const r = { id: c.id, label: c.label, local: c.local };
  // /input delivers the deep link to the running app (roInputEvent), so TTFF is warm and comparable to
  // pressing OK on home; /launch would cold-restart the app. Fall back to /launch if the app isn't running.
  await ecp(`/input?${new URLSearchParams(c.params)}`, "POST");
  let start = await waitEvent(mark, (e) => e.type === "session_start" && e.titleId === c.id, 5_000);
  if (!start) {
    await ecp(`/launch/dev?${new URLSearchParams(c.params)}`, "POST");
    start = await waitEvent(mark, (e) => e.type === "session_start" && e.titleId === c.id, 15_000);
    if (start) r.coldLaunch = true;
  }
  if (!start) { r.result = "no session (deep link not handled)"; console.log(r.result); results.push(r); continue; }
  const sid = start.sessionId;
  const first = await waitEvent(mark, (e) => e.sessionId === sid && ["first_frame", "error", "session_end"].includes(e.type), 30_000);
  if (first?.type === "first_frame") {
    const until = Date.now() + c.playSec * 1000;
    while (Date.now() < until && !events(mark).some((e) => e.sessionId === sid && e.type === "session_end")) await sleep(500);
  }
  if (!events(mark).some((e) => e.sessionId === sid && e.type === "session_end")) {
    await press("Back");
    await waitEvent(mark, (e) => e.sessionId === sid && e.type === "session_end", 10_000);
  }
  const ev = events(mark).filter((e) => e.sessionId === sid);
  const end = ev.find((e) => e.type === "session_end");
  const segs = host.log.slice(hostMark).filter((q) => /\.(m4s|ts)$/.test(q.path));
  const starts = events(mark).filter((e) => e.type === "session_start" && e.titleId === c.id).length;
  Object.assign(r, {
    sessionStarts: starts,
    result: starts > 1 ? `restarted (${starts} sessions)` : first?.type === "first_frame" ? (end?.endReason === "error" ? "error after start" : "played") : (ev.find((e) => e.type === "error") ? "error" : "no first frame"),
    ttffMs: ev.find((e) => e.type === "first_frame")?.startupMs ?? null,
    rebuffers: ev.filter((e) => e.type === "rebuffer_start").length,
    bitratesKbps: ev.filter((e) => e.type === "bitrate_change").map((e) => e.bitrateKbps),
    errors: ev.filter((e) => e.type === "error").map((e) => e.errorCode),
    endReason: end?.endReason ?? null,
    endPositionSec: end?.positionSec ?? null,
    playerErrors: log.lines.slice(mark).filter((l) => l.includes("[player] error")).map((l) => l.trim()),
  });
  if (c.local) Object.assign(r, {
    segmentRequests: segs.length,
    renditions: Object.fromEntries(Object.entries(segs.reduce((a, q) => { const k = rendition(q.path); a[k] = (a[k] ?? 0) + 1; return a; }, {}))),
    ports: [...new Set(host.log.slice(hostMark).map((q) => q.port))],
    cmcdOnSegments: segs.filter((q) => q.cmcd).length,
    notFound: host.log.slice(hostMark).filter((q) => q.status === 404).map((q) => `${q.port}${q.path}`),
    requests: host.log.slice(hostMark).map((q) => ({ ...q, t: q.t - start.tsMs })),
  });
  console.log(`${r.result}${r.ttffMs != null ? `, TTFF ${r.ttffMs} ms` : ""}${r.errors.length ? `, ${r.errors.join(" ")}` : ""}`);
  results.push(r);
  await sleep(1500);
  // A crashed app must stop the run loudly, not show up as later cases timing out.
  if (!(await appAlive()) || crashLines(log.lines).length) {
    r.result = `APP EXITED during or after this case${crashLines(log.lines).length ? " (BrightScript error)" : " (no BrightScript error: native crash or exit)"}`;
    console.log(r.result);
    break;
  }
}
log.close();
await sleep(12_000); // the app's sender flushes every 10 s
const ingestAfter = await rokuSessions();
const sessionsSent = results.filter((r) => r.result !== "no session (deep link not handled)").length;
const ingest = ingestBefore && ingestAfter ? { url: reportUrl, before: ingestBefore.sessions, after: ingestAfter.sessions, sessionsSent, roku: ingestAfter } : { url: reportUrl, unreachable: true };
console.log(ingest.unreachable ? `fc-qoe-ingest not reachable at ${reportUrl}` : `fc-qoe-ingest: roku sessions ${ingest.before} -> ${ingest.after} (${sessionsSent} played)`);
steer?.kill();
await host.close();
mkdirSync("reports", { recursive: true });
writeFileSync("reports/streams.json", JSON.stringify({ device: process.env.ROKU_HOST ?? "192.168.68.57", at: new Date().toISOString(), steering: realSteering ? "fcpack.steering" : "stub", ingest, results }, null, 2));
writeFileSync("reports/streams-console.log", log.lines.join("\n"));
const ingestOk = ingest.unreachable || ingest.after - ingest.before >= sessionsSent;
process.exit(results.filter((r) => r.local || r.drmServer).every((r) => r.result === "played") && ingestOk ? 0 : 1);
