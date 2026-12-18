// Local stream host for on-device tests. steering:false leaves 8095 to the real fcpack.steering service.
// Serves fc-contracts fixtures/streams and build/streams on the LAN:
//   8091 origin, 8093 "cdn-a", 8094 "cdn-b" (same files; the fixture ladder's multi-CDN BaseURLs), 8095 a
//   DASH content-steering stub. Manifests get localhost rewritten to this machine's LAN address, because
//   localhost on the TV is the TV. Every request is logged with its port, path, status, bytes and CMCD data.
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

export function rewriteManifest(text, devHost) {
  return text.replace(/(https?:\/\/)(localhost|127\.0\.0\.1)(?=[:/])/g, `$1${devHost}`);
}

export function cmcdOf(url, headers) {
  const parse = (s) => Object.fromEntries(s.split(",").filter(Boolean).map((kv) => { const i = kv.indexOf("="); return i < 0 ? [kv, true] : [kv.slice(0, i), kv.slice(i + 1)]; }));
  const q = url.searchParams.get("CMCD");
  if (q) return parse(q);
  const h = ["cmcd-request", "cmcd-object", "cmcd-status", "cmcd-session"].map((k) => headers[k]).filter(Boolean);
  return h.length ? parse(h.join(",")) : null;
}

const TYPES = { ".mpd": "application/dash+xml", ".m3u8": "application/vnd.apple.mpegurl", ".m4s": "video/iso.segment", ".mp4": "video/mp4", ".ts": "video/mp2t", ".json": "application/json" };
export const contentType = (p) => TYPES[path.extname(p)] ?? "application/octet-stream";

export const lanAddress = () => Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === "IPv4" && !i.internal)?.address;

export function startStreamHost({ devHost = lanAddress(), roots, failPorts = [], steering = true } = {}) {
  const require = createRequire(import.meta.url);
  roots ??= [path.join(path.dirname(require.resolve("@fire-channel/contracts/fixtures/home.json")), "streams"), path.resolve("build/streams")];
  const log = [];
  const servers = [];
  const handler = (port) => (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const entry = { t: Date.now(), port, path: url.pathname, status: 404, bytes: 0, cmcd: cmcdOf(url, req.headers) };
    log.push(entry);
    res.setHeader("Access-Control-Allow-Origin", "*");
    if (failPorts.includes(port)) { entry.status = res.statusCode = 503; return res.end(); } // simulated CDN outage
    if (port === 8095) { // content steering: keep the manifest's default order
      entry.status = 200;
      return res.end(JSON.stringify({ VERSION: 1, TTL: 300, "SERVICE-LOCATION-PRIORITY": ["cdn-a", "cdn-b"] }));
    }
    const rel = path.normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, "");
    if (rel.startsWith("..")) { res.statusCode = 400; return res.end(); }
    const file = roots.map((r) => path.join(r, rel)).find((f) => existsSync(f) && statSync(f).isFile());
    if (!file) { res.statusCode = 404; return res.end(); }
    res.setHeader("Content-Type", contentType(file));
    if (/\.(mpd|m3u8)$/.test(file)) {
      const body = Buffer.from(rewriteManifest(readFileSync(file, "utf8"), devHost));
      entry.status = 200; entry.bytes = body.length;
      return res.end(body);
    }
    const size = statSync(file).size;
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? "");
    const [start, end] = range ? [Number(range[1]), range[2] ? Number(range[2]) : size - 1] : [0, size - 1];
    res.statusCode = entry.status = range ? 206 : 200;
    entry.bytes = end - start + 1;
    res.setHeader("Content-Length", entry.bytes);
    res.setHeader("Accept-Ranges", "bytes");
    if (range) res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
    createReadStream(file, { start, end }).pipe(res);
  };
  const ready = Promise.all([8091, 8093, 8094, ...(steering ? [8095] : [])].map((port) => new Promise((resolve, reject) => {
    const s = http.createServer(handler(port));
    s.once("error", reject);
    s.listen(port, "0.0.0.0", () => resolve());
    servers.push(s);
  })));
  return { devHost, log, failPorts, ready, origin: `http://${devHost}:8091`, close: () => Promise.all(servers.map((s) => new Promise((r) => s.close(r)))) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const h = startStreamHost();
  await h.ready;
  console.log(`stream host on ${h.origin} (+ :8093 cdn-a, :8094 cdn-b, :8095 steering). Ctrl-C to stop.`);
}
