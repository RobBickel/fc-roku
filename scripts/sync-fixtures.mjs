// Copies the shared catalog fixture from fc-contracts into the app package (src/data, gitignored).
import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
mkdirSync("src/data", { recursive: true });
copyFileSync(require.resolve("@fire-channel/contracts/fixtures/home.json"), "src/data/home.json");
console.log("synced src/data/home.json from @fire-channel/contracts");
