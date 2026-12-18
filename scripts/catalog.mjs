// Adapts the shared catalog fixture for the Roku package.
// - Local dev-server URLs (localhost / 127.0.0.1) are rewritten to the build machine's LAN address, because
//   "localhost" on the TV is the TV.
// - Titles whose DRM scheme Roku has no CDM for (ClearKey) are left out; Roku plays Widevine and PlayReady.
const ROKU_DRM = new Set(["widevine", "playready"]);
const LOCAL = /^(https?:\/\/)(localhost|127\.0\.0\.1)(?=[:/])/;

export function forRoku(home, { devHost }) {
  const rails = home.rails
    .map((rail) => ({
      ...rail,
      titles: rail.titles
        .filter((t) => !t.stream.drm || ROKU_DRM.has(t.stream.drm.scheme))
        .map((t) => ({ ...t, stream: { ...t.stream, url: t.stream.url.replace(LOCAL, `$1${devHost}`),
          ...(t.stream.drm ? { drm: { ...t.stream.drm, licenseUrl: t.stream.drm.licenseUrl?.replace(LOCAL, `$1${devHost}`) } } : {}) } })),
    }))
    .filter((rail) => rail.titles.length > 0);
  return { ...home, rails };
}

/** Catalog-relative image paths the app must bundle (pkg:/data/<path>). */
export function artworkPaths(home) {
  return home.rails.flatMap((r) => r.titles).flatMap((t) => (t.artwork ? [t.artwork.thumbnail, t.artwork.backdrop] : []));
}

/** Appends a local catalog layer (catalog.local.json: git-ignored, for private test media) after the shared rails. */
export function withLocal(shared, local) {
  return local ? { ...shared, rails: [...shared.rails, ...local.rails] } : shared;
}
