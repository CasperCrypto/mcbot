import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APP_DATA_MAX_BYTES, appFile, appPolicy, listAppData, listApps, readAppData, writeAppData } from "./apps";
import { startEngine, type Engine } from "./server";

function files(): string {
  const dir = mkdtempSync(join(tmpdir(), "mcbot-apps-"));
  const crm = join(dir, "apps", "crm");
  mkdirSync(join(crm, "js"), { recursive: true });
  writeFileSync(join(crm, "app.json"), JSON.stringify({ name: "CRM", icon: "📇", description: "Customers and deals" }));
  writeFileSync(join(crm, "index.html"), "<!doctype html><h1>CRM</h1>");
  writeFileSync(join(crm, "js", "app.js"), "console.log(1)");
  writeFileSync(join(crm, "icon.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
  writeFileSync(join(crm, ".secret"), "no");
  // Not apps: no index.html, a bad id, no app.json.
  mkdirSync(join(dir, "apps", "draft"), { recursive: true });
  writeFileSync(join(dir, "apps", "draft", "app.json"), "{}");
  mkdirSync(join(dir, "apps", "Bad Name"), { recursive: true });
  mkdirSync(join(dir, "apps", "notes"), { recursive: true });
  writeFileSync(join(dir, "apps", "notes", "index.html"), "x");
  return dir;
}

describe("apps", () => {
  it("lists the apps with an app.json and an index.html", () => {
    const apps = listApps(files());
    expect(apps).toEqual([{ id: "crm", name: "CRM", icon: "📇", description: "Customers and deals", glyph: true, updatedAt: expect.any(Number) }]);
    expect(listApps(join(tmpdir(), "no-such-folder"))).toEqual([]);
  });

  it("serves an app's own files only: never a dotfile, its data or anything outside it", () => {
    const dir = files();
    expect(appFile(dir, "crm", "")).toMatchObject({ type: "text/html; charset=utf-8" });
    expect(appFile(dir, "crm", "js/app.js")).toMatchObject({ type: "text/javascript; charset=utf-8" });
    for (const bad of [".secret", "../crm/index.html", "js/../../x", "data/contacts.json", "nope.html"]) expect(appFile(dir, "crm", bad), bad).toBeNull();
    expect(appFile(dir, "../apps", "index.html")).toBeNull();
  });

  it("keeps an app's data as JSON files agents can read and write too", async () => {
    const dir = files();
    expect(await readAppData(dir, "crm", "contacts")).toBeNull();
    await writeAppData(dir, "crm", "contacts", [{ name: "Ada", stage: "lead" }]);
    expect(JSON.parse(readFileSync(join(dir, "apps", "crm", "data", "contacts.json"), "utf8"))).toEqual([{ name: "Ada", stage: "lead" }]);
    expect(await readAppData(dir, "crm", "contacts")).toEqual([{ name: "Ada", stage: "lead" }]);
    expect(await listAppData(dir, "crm")).toEqual(["contacts"]);
    await writeAppData(dir, "crm", "contacts", null);
    expect(await listAppData(dir, "crm")).toEqual([]);
    await expect(writeAppData(dir, "crm", "../x", 1)).rejects.toThrow(/A key is/);
    await expect(writeAppData(dir, "crm", "big", "x".repeat(APP_DATA_MAX_BYTES))).rejects.toThrow(/1 MB/);
    await expect(readAppData(dir, "ghost", "x")).rejects.toThrow(/No app/);
  });

  it("sandboxes an app: no network, no McBot origin, framed only by McBot", () => {
    const p = appPolicy("http://127.0.0.1:4317", ["tauri://localhost", "http://localhost:5173"]);
    expect(p).toContain("connect-src 'none'");
    expect(p).toContain("form-action 'none'");
    expect(p).toContain("frame-ancestors tauri://localhost http://localhost:5173");
    expect(p).toMatch(/sandbox allow-scripts allow-forms allow-modals allow-downloads$/);
    expect(p).not.toContain("allow-same-origin");
    expect(appPolicy("x", [])).toContain("frame-ancestors 'none'");
  });
});

describe("apps in the engine", () => {
  let engine: Engine;
  let workspace: string;
  const ORIGIN = "http://localhost:5173";
  beforeAll(async () => {
    workspace = mkdtempSync(join(tmpdir(), "mcbot-apps-engine-"));
    const crm = join(workspace, "files", "apps", "crm");
    mkdirSync(crm, { recursive: true });
    writeFileSync(join(crm, "app.json"), JSON.stringify({ name: "CRM" }));
    writeFileSync(join(crm, "index.html"), "<h1>CRM</h1>");
    engine = await startEngine({ workspace, hermesHome: join(workspace, "hermes"), managedRoot: false, port: 0, host: "127.0.0.1", allowedOrigins: [ORIGIN] });
  });
  afterAll(async () => engine?.close());

  it("serves an app at its secret address with its sandbox, and its data through the API", async () => {
    const list = (await (await fetch(`${engine.url}/api/apps`, { headers: { origin: ORIGIN } })).json()) as { apps: { id: string }[]; base: string };
    expect(list.apps.map((a) => a.id)).toEqual(["crm"]);
    expect(list.base).toMatch(/^\/apps\/[a-f0-9]{24}$/);
    const page = await fetch(`${engine.url}${list.base}/crm/index.html`);
    expect(page.status).toBe(200);
    expect(await page.text()).toBe("<h1>CRM</h1>");
    expect(page.headers.get("content-security-policy")).toContain("connect-src 'none'");
    expect(page.headers.get("content-security-policy")).toContain(`frame-ancestors ${ORIGIN}`);
    expect((await fetch(`${engine.url}${list.base}/_kit/mcbot.js`)).headers.get("content-type")).toContain("javascript");
    // Without the secret, from another site, or for another app's data: nothing.
    expect((await fetch(`${engine.url}/apps/${"0".repeat(24)}/crm/index.html`)).status).toBe(404);
    expect((await fetch(`${engine.url}${list.base}/crm/index.html`, { headers: { origin: "https://evil.example" } })).status).toBe(404);
    expect((await fetch(`${engine.url}/api/apps`, { headers: { origin: "https://evil.example" } })).status).toBe(403);
    const save = await fetch(`${engine.url}/api/apps/data`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ app: "crm", key: "deals", value: [{ name: "Acme", value: 1200 }] }) });
    expect(save.status).toBe(200);
    expect(await (await fetch(`${engine.url}/api/apps/data?app=crm&key=deals`, { headers: { origin: ORIGIN } })).json()).toEqual({ value: [{ name: "Acme", value: 1200 }] });
    expect(await (await fetch(`${engine.url}/api/apps/data?app=crm`, { headers: { origin: ORIGIN } })).json()).toEqual({ keys: ["deals"] });
  });
});
