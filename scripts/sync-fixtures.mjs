// Writes the Roku catalog (src/data/home.json, gitignored) from the shared fixture in fc-contracts.
// FC_DEV_HOST overrides the address used for local dev servers (default: this machine's first LAN IPv4).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import { forRoku } from "./catalog.mjs";

const require = createRequire(import.meta.url);
const lan = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === "IPv4" && !i.internal)?.address;
const devHost = process.env.FC_DEV_HOST ?? lan ?? "localhost";
const home = JSON.parse(readFileSync(require.resolve("@fire-channel/contracts/fixtures/home.json"), "utf8"));
mkdirSync("src/data", { recursive: true });
writeFileSync("src/data/home.json", JSON.stringify(forRoku(home, { devHost }), null, 2));
// Where the app sends QoE events (fc-qoe-ingest). FC_QOE_URL overrides; default is the ingest dev server on this machine.
const qoeUrl = process.env.FC_QOE_URL ?? `http://${devHost}:8092/v1/events`;
// DRM renewals every 5 min (half the 10-min lease); FC_DRM_RENEW_SEC shortens it for on-device tests.
const drmRenewSec = Number(process.env.FC_DRM_RENEW_SEC ?? 300);
writeFileSync("src/data/config.json", JSON.stringify({ qoeUrl, drmRenewSec }, null, 2));
console.log(`QoE events -> ${qoeUrl}`);
console.log(`synced src/data/home.json from @fire-channel/contracts (local dev servers -> ${devHost})`);
