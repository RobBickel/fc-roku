import { test } from "node:test";
import assert from "node:assert/strict";
import { cmcdOf, contentType, rewriteManifest } from "../scripts/stream-host.mjs";

test("manifests point local CDN and steering hosts at the LAN address the TV can reach", () => {
  const mpd = `<ContentSteering>http://localhost:8095/v1/steer</ContentSteering>
<BaseURL serviceLocation="cdn-a">http://localhost:8093/x/</BaseURL>
<BaseURL serviceLocation="cdn-b">http://127.0.0.1:8094/x/</BaseURL>
<BaseURL>https://cdn.example.com/x/</BaseURL>`;
  const out = rewriteManifest(mpd, "192.168.68.51");
  assert.match(out, /http:\/\/192\.168\.68\.51:8095\/v1\/steer/);
  assert.match(out, /http:\/\/192\.168\.68\.51:8093\/x\//);
  assert.match(out, /http:\/\/192\.168\.68\.51:8094\/x\//);
  assert.match(out, /https:\/\/cdn\.example\.com\/x\//);
  assert.doesNotMatch(out, /localhost|127\.0\.0\.1/);
});

test("CMCD is read from the query string or the CMCD request headers", () => {
  assert.deepEqual(cmcdOf(new URL("http://h/seg.m4s?CMCD=br%3D3000%2Cbl%3D8000%2Csid%3D%22abc%22"), {}), { br: "3000", bl: "8000", sid: '"abc"' });
  assert.deepEqual(cmcdOf(new URL("http://h/seg.m4s"), { "cmcd-object": "br=800,ot=v", "cmcd-session": 'sid="s1"' }), { br: "800", ot: "v", sid: '"s1"' });
  assert.equal(cmcdOf(new URL("http://h/seg.m4s"), {}), null);
});

test("content types players expect", () => {
  assert.equal(contentType("a/manifest.mpd"), "application/dash+xml");
  assert.equal(contentType("a/master.m3u8"), "application/vnd.apple.mpegurl");
  assert.equal(contentType("a/chunk-1.m4s"), "video/iso.segment");
  assert.equal(contentType("a/seg000.ts"), "video/mp2t");
});

test("a CDN port can be failed, to test multi-CDN failover", async () => {
  const { startStreamHost } = await import("../scripts/stream-host.mjs");
  const h = startStreamHost({ devHost: "127.0.0.1", failPorts: [8093], roots: [new URL("../src", import.meta.url).pathname] });
  await h.ready;
  try {
    assert.equal((await fetch("http://127.0.0.1:8093/manifest")).status, 503);
    assert.equal((await fetch("http://127.0.0.1:8094/manifest")).status, 200);
    assert.deepEqual(h.log.map((q) => [q.port, q.status]), [[8093, 503], [8094, 200]]);
  } finally { await h.close(); }
});

test("can leave the steering port to the real fcpack.steering service", async () => {
  const { startStreamHost } = await import("../scripts/stream-host.mjs");
  const h = startStreamHost({ devHost: "127.0.0.1", steering: false, roots: [new URL("../src", import.meta.url).pathname] });
  await h.ready;
  try {
    await assert.rejects(fetch("http://127.0.0.1:8095/v1/steer"));
  } finally { await h.close(); }
});
