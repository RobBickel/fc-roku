// Publishes catalog.local.json (git-ignored, private test media) into a local fc-catalog through its admin API, so the
// TV gets those titles from the catalog service like everything else (architecture §6.4). Re-running is safe.
// Env: FC_CATALOG_ADMIN (default http://localhost:8097), FC_CATALOG_ADMIN_TOKEN (default: the dev token).
import { readFileSync } from "node:fs";

const base = process.env.FC_CATALOG_ADMIN ?? "http://localhost:8097";
const token = process.env.FC_CATALOG_ADMIN_TOKEN ?? "dev-only-admin-token-change-me-0123456789";
const local = JSON.parse(readFileSync("catalog.local.json", "utf8"));
const call = async (method, path, body) => {
  const r = await fetch(`${base}${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  return { status: r.status, json: r.headers.get("content-type")?.includes("json") ? await r.json() : null };
};

for (const rail of local.rails) {
  for (const t of rail.titles) {
    const put = await call("PUT", `/admin/v1/titles/${t.id}`, t);
    if (put.status !== 200) throw new Error(`${t.id}: PUT ${put.status} ${JSON.stringify(put.json)}`);
    let status = put.json.status;
    for (const to of ["processing", "in_review", "approved", "published"]) {
      if (status === "published") break;
      const r = await call("POST", `/admin/v1/titles/${t.id}/transitions`, { to, reason: "local media (catalog.local.json)" });
      if (r.status === 200) status = r.json.status;
    }
    console.log(`${t.id}: ${status}`);
  }
}
const rails = (await call("GET", "/admin/v1/rails")).json.filter((r) => !local.rails.some((l) => l.id === r.id));
await call("PUT", "/admin/v1/rails", [...rails, ...local.rails.map((r) => ({ id: r.id, name: r.name, titleIds: r.titles.map((t) => t.id) }))]);
console.log(`rails: ${[...rails.map((r) => r.id), ...local.rails.map((r) => r.id)].join(", ")}`);
