// Shared device helpers. Host: ROKU_HOST. Developer password: ROKU_DEV_PASSWORD, or the macOS keychain item
// "roku-dev" (add it once with: security add-generic-password -a rokudev -s roku-dev -w).
// The password is never printed.
import { execFileSync } from "node:child_process";
import net from "node:net";
import { rokuDeploy } from "roku-deploy";

export const host = process.env.ROKU_HOST ?? "192.168.68.57";

export function password() {
  if (process.env.ROKU_DEV_PASSWORD) return process.env.ROKU_DEV_PASSWORD;
  try {
    return execFileSync("security", ["find-generic-password", "-a", "rokudev", "-s", "roku-dev", "-w"], { encoding: "utf8" }).trim();
  } catch {
    throw new Error('No Roku developer password: set ROKU_DEV_PASSWORD or run `security add-generic-password -a rokudev -s roku-dev -w`');
  }
}

/** Zips a staged build and sideloads it as the dev channel (replaces any previous dev channel). */
export async function sideload(stagingDir) {
  await rokuDeploy.deploy({ host, password: password(), rootDir: stagingDir, files: ["**/*"], outDir: "build/out", outFile: "fc-roku" });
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
