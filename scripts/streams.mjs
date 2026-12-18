// On-device stream matrix: plays each stream on the Roku by deep link, then reports TTFF, rebuffers, bitrate
// switches, errors and (for streams served by the local stream host) which renditions, CDNs and CMCD keys the
// TV actually requested. Local fixture streams are the deterministic cases; public catalog titles are a
// compatibility check against third-party hosts and can fail for reasons outside this repo.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { console8085, ecp, press, sideload, sleep } from "./roku.mjs";
import { startStreamHost } from "./stream-host.mjs";

const home = JSON.parse(readFileSync("src/data/home.json", "utf8"));
const only = process.argv.slice(2);

const host = startStreamHost();
await host.ready;
const local = (id, p, format, playSec) => ({ id, local: true, params: { contentId: id, mediaType: "movie", streamUrl: `${host.origin}${p}`, streamFormat: format }, playSec });
const cases = [
  local("e2e-ladder-dash", "/ladder/manifest.mpd", "dash", 30),
  local("e2e-ladder-hls", "/ladder/master.m3u8", "hls", 30),
  local("e2e-fixture-hls-ts", "/hls/fixture.m3u8", "hls", 10),
  ...home.rails.flatMap((r) => r.titles).map((t) => ({
    id: t.id, local: t.stream.url.startsWith(host.origin), params: { contentId: t.id, mediaType: "movie" }, playSec: 15,
  })),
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
  Object.assign(r, {
    result: first?.type === "first_frame" ? (end?.endReason === "error" ? "error after start" : "played") : (ev.find((e) => e.type === "error") ? "error" : "no first frame"),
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
}
log.close();
await host.close();
mkdirSync("reports", { recursive: true });
writeFileSync("reports/streams.json", JSON.stringify({ device: process.env.ROKU_HOST ?? "192.168.68.57", at: new Date().toISOString(), results }, null, 2));
writeFileSync("reports/streams-console.log", log.lines.join("\n"));
process.exit(results.filter((r) => r.local).every((r) => r.result === "played") ? 0 : 1);
