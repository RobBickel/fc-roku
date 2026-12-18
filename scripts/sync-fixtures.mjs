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
writeFileSync("src/data/config.json", JSON.stringify({ qoeUrl }, null, 2));
console.log(`QoE events -> ${qoeUrl}`);
console.log(`synced src/data/home.json from @fire-channel/contracts (local dev servers -> ${devHost})`);
