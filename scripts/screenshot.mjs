// Saves a screenshot of the dev channel from the Roku's developer installer: node scripts/screenshot.mjs <out.(jpg|png)>
import path from "node:path";
import { rokuDeploy } from "roku-deploy";
import { host, password } from "./roku.mjs";
const out = process.argv[2] ?? "reports/screenshot.jpg";
const file = await rokuDeploy.takeScreenshot({ host, password: password(), outDir: path.dirname(out), outFile: path.basename(out, path.extname(out)) });
console.log(file);
