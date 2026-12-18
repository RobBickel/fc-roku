// Writes the Roku catalog (src/data/home.json, gitignored) from the shared fixture in fc-contracts.
// FC_DEV_HOST overrides the address used for local dev servers (default: this machine's first LAN IPv4).
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import os from "node:os";
import { artworkPaths, forRoku, withLocal } from "./catalog.mjs";

const require = createRequire(import.meta.url);
const lan = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === "IPv4" && !i.internal)?.address;
const devHost = process.env.FC_DEV_HOST ?? lan ?? "localhost";
const home = JSON.parse(readFileSync(require.resolve("@fire-channel/contracts/fixtures/home.json"), "utf8"));
mkdirSync("src/data", { recursive: true });
// catalog.local.json (git-ignored): private test media served from this machine, e.g. build/streams/<title>/.
const local = existsSync("catalog.local.json") ? JSON.parse(readFileSync("catalog.local.json", "utf8")) : null;
const roku = forRoku(withLocal(home, local), { devHost });
writeFileSync("src/data/home.json", JSON.stringify(roku, null, 2));
// Artwork for the titles kept, next to the catalog (paths are catalog-relative).
const fixtures = path.dirname(require.resolve("@fire-channel/contracts/fixtures/home.json"));
rmSync("src/data/artwork", { recursive: true, force: true });
for (const p of artworkPaths(forRoku(home, { devHost }))) {
  mkdirSync(path.dirname(`src/data/${p}`), { recursive: true });
  copyFileSync(path.join(fixtures, p), `src/data/${p}`);
}
// Where the app sends QoE events (fc-qoe-ingest). FC_QOE_URL overrides; default is the ingest dev server on this machine.
const qoeUrl = process.env.FC_QOE_URL ?? `http://${devHost}:8092/v1/events`;
// DRM renewals every 5 min (half the 10-min lease); FC_DRM_RENEW_SEC shortens it for on-device tests.
const drmRenewSec = Number(process.env.FC_DRM_RENEW_SEC ?? 300);
// The live catalog (fc-catalog). FC_CATALOG_URL overrides; "" disables it (bundled catalog only).
const catalogUrl = process.env.FC_CATALOG_URL ?? `http://${devHost}:8097/v1/home`;
// Watch progress (fc-progress). FC_PROGRESS_URL overrides; "" disables resume.
const progressUrl = process.env.FC_PROGRESS_URL ?? `http://${devHost}:8096`;
writeFileSync("src/data/config.json", JSON.stringify({ qoeUrl, drmRenewSec, catalogUrl, progressUrl, devHost }, null, 2));
console.log(`catalog -> ${catalogUrl || "(bundled only)"}`);
console.log(`QoE events -> ${qoeUrl}`);
console.log(`synced src/data/home.json from @fire-channel/contracts (local dev servers -> ${devHost})`);
