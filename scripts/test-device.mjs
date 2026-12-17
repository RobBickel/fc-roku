// Runs the Rooibos unit tests on the Roku: sideloads the test build and reads results from the debug console.
import { writeFileSync, mkdirSync } from "node:fs";
import { console8085, sideload } from "./roku.mjs";

const log = console8085();
await log.ready;
await sideload("build/test");
let ok = false;
try {
  const result = await log.waitFor(/RESULT: (Success|Fail)/, 180_000, "the Rooibos RESULT line");
  ok = result.includes("Success");
} finally {
  log.close();
  mkdirSync("reports", { recursive: true });
  writeFileSync("reports/rooibos.log", log.lines.join("\n"));
}
const report = log.lines.filter((l) => /^(\s*\|?\s*)?(RESULT|Total|Passed|Failed|Crashed|Ignored|Time)|\[FAIL\]|FAIL|Error|ERROR|crash/i.test(l));
console.log(report.join("\n"));
process.exit(ok ? 0 : 1);
