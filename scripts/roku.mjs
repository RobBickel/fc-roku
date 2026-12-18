// Shared device helpers. Host: ROKU_HOST. Developer password, first found of: devpass.txt in the repo root
// (gitignored), ROKU_DEV_PASSWORD, or the macOS keychain item "roku-dev". The password is never printed.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import net from "node:net";
import { rokuDeploy } from "roku-deploy";

export const host = process.env.ROKU_HOST ?? "192.168.68.57";

export function password() {
  if (existsSync("devpass.txt")) return readFileSync("devpass.txt", "utf8").trim();
  if (process.env.ROKU_DEV_PASSWORD) return process.env.ROKU_DEV_PASSWORD;
  try {
    return execFileSync("security", ["find-generic-password", "-a", "rokudev", "-s", "roku-dev", "-w"], { encoding: "utf8" }).trim();
  } catch {
    throw new Error('No Roku developer password: put it in devpass.txt, set ROKU_DEV_PASSWORD, or run `security add-generic-password -a rokudev -s roku-dev -w`');
  }
}

/** Zips a staged build and sideloads it as the dev channel (replaces any previous dev channel). */
export async function sideload(stagingDir) {
  await rokuDeploy.deploy({ host, password: password(), rootDir: stagingDir, files: ["**/*"], outDir: "build/out", outFile: "fc-roku",
    // roku-deploy also reads bsconfig.json, whose stagingDir is our build output; give it its own scratch dir.
    stagingDir: "build/out/.staging", retainStagingDir: false });
}

/** Opens the BrightScript debug console (port 8085) and collects lines. Connect before sideloading. */
export function console8085() {
  const lines = [];
  const waiters = [];
  let buf = "";
  const sock = net.connect(8085, host);
  sock.setEncoding("utf8");
  sock.on("data", (d) => {
    buf += d;
    const parts = buf.split(/\r?\n/);
    buf = parts.pop();
    for (const l of parts) {
      lines.push(l);
      if (process.env.ROKU_ECHO) console.log(`  | ${l}`);
      for (const w of [...waiters]) if (w.re.test(l)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(l); }
    }
  });
  const ready = new Promise((res, rej) => { sock.once("connect", res); sock.once("error", rej); });
  return {
    lines, ready,
    waitFor(re, ms, what = String(re)) {
      const hit = lines.find((l) => re.test(l));
      if (hit) return Promise.resolve(hit);
      return new Promise((resolve, reject) => {
        const w = { re, resolve };
        waiters.push(w);
        setTimeout(() => { waiters.splice(waiters.indexOf(w), 1); reject(new Error(`timed out after ${ms} ms waiting for ${what}`)); }, ms);
      });
    },
    close() { sock.destroy(); },
  };
}

export async function ecp(path, method = "GET") {
  const r = await fetch(`http://${host}:8060${path}`, { method });
  if (!r.ok) throw new Error(`ECP ${method} ${path}: ${r.status}`);
  return r.text();
}
export const press = (key) => ecp(`/keypress/${key}`, "POST");
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The SceneGraph node tree from the developer debug server (port 8080, `sgnodes all`). Works in any ECP mode. */
export function sgnodes() {
  return new Promise((resolve, reject) => {
    const sock = net.connect(8080, host);
    let out = "";
    let timer;
    sock.setEncoding("utf8");
    sock.on("error", reject);
    sock.once("connect", () => setTimeout(() => sock.write("sgnodes all\n"), 300));
    sock.on("data", (d) => {
      out += d;
      clearTimeout(timer);
      if (out.includes("</All_Nodes>")) { sock.destroy(); resolve(out); }
      else timer = setTimeout(() => { sock.destroy(); resolve(out); }, 1500);
    });
  });
}

/** True when the named node (by id/name) has the given attribute value in the tree. */
export const nodeHas = (tree, name, attr, value) =>
  new RegExp(`<\\w+[^>]*name="${name}"[^>]*${attr}="${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).test(tree);

/** True while our dev channel is the foreground app. A crash or exit drops the TV back to the Roku home screen. */
export async function appAlive() {
  return (await ecp("/query/active-app")).includes('id="dev"');
}

/** BrightScript runtime errors in console output. A native player crash prints nothing, so also check appAlive(). */
export const crashLines = (lines) => lines.filter((l) => /Runtime Error|BrightScript Micro Debugger|Backtrace:/i.test(l));
