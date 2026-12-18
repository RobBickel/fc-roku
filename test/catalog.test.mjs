import { test } from "node:test";
import assert from "node:assert/strict";
import { forRoku } from "../scripts/catalog.mjs";

const home = { rails: [
  { id: "a", name: "A", titles: [
    { id: "web", stream: { url: "https://cdn.example/x.m3u8", format: "hls" } },
    { id: "local", stream: { url: "http://localhost:8091/f/manifest.mpd", format: "dash" } },
    { id: "loop", stream: { url: "http://127.0.0.1:8091/g.mpd", format: "dash" } },
  ] },
  { id: "protected", name: "Protected", titles: [
    { id: "ck", stream: { url: "http://localhost:8091/c.mpd", format: "dash", drm: { scheme: "clearkey", licenseUrl: "http://localhost:8090/v1/license/clearkey" } } },
  ] },
] };

test("local dev-server URLs point at the build machine, since localhost on the TV is the TV", () => {
  const out = forRoku(home, { devHost: "192.168.68.51" });
  assert.deepEqual(out.rails[0].titles.map((t) => t.stream.url), [
    "https://cdn.example/x.m3u8",
    "http://192.168.68.51:8091/f/manifest.mpd",
    "http://192.168.68.51:8091/g.mpd",
  ]);
});

test("titles needing a DRM scheme Roku can't play are left out, and empty rails with them", () => {
  const out = forRoku(home, { devHost: "10.0.0.2" });
  assert.deepEqual(out.rails.map((r) => r.id), ["a"]);
});

test("Widevine and PlayReady titles stay", () => {
  const h = { rails: [{ id: "p", name: "P", titles: [{ id: "wv", stream: { url: "https://x/y.mpd", format: "dash", drm: { scheme: "widevine" } } }] }] };
  assert.equal(forRoku(h, { devHost: "h" }).rails[0].titles.length, 1);
});

test("does not modify the input", () => {
  const copy = structuredClone(home);
  forRoku(home, { devHost: "h" });
  assert.deepEqual(home, copy);
});

test("artwork paths of the titles kept, so the build bundles exactly those images", async () => {
  const { artworkPaths } = await import("../scripts/catalog.mjs");
  const h = { rails: [{ id: "a", name: "A", titles: [
    { id: "x", stream: { url: "https://c/x.m3u8", format: "hls" }, artwork: { thumbnail: "artwork/x/thumb.jpg", backdrop: "artwork/x/backdrop.jpg" } },
    { id: "y", stream: { url: "https://c/y.m3u8", format: "hls" } },
  ] }] };
  assert.deepEqual(artworkPaths(forRoku(h, { devHost: "h" })), ["artwork/x/thumb.jpg", "artwork/x/backdrop.jpg"]);
});
