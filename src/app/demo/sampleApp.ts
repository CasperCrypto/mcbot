/**
 * The demo's app, as an agent would build one (engine/apps.ts): a small CRM in the shared files' apps/crm/,
 * using McBot's kit for its look and `window.mcbot` for its data and to ask an agent. The browser demo has no
 * engine to serve it, so its page carries the kit inline and is drawn straight into the sandboxed frame.
 */
import { APP_KIT_CSS, APP_KIT_JS } from "../../../engine/appKit";
import type { AppInfo } from "../../contracts/api";

export const DEMO_APP: AppInfo = { id: "crm", name: "CRM", icon: "📇", description: "Customers and deals, kept by the team", glyph: false, updatedAt: 1_764_000_000_000 };

export const DEMO_APP_DATA: Record<string, unknown> = {
  contacts: [
    { name: "Ada Lovelace", company: "Analytical Co.", stage: "Customer", value: 4800, next: "Renewal call on Friday" },
    { name: "Grace Hopper", company: "Compiler Labs", stage: "Proposal", value: 12000, next: "Send the pricing page" },
    { name: "Alan Turing", company: "Bletchley Data", stage: "Lead", value: 0, next: "First call" },
  ],
};

const APP_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>CRM</title>
<link rel="stylesheet" href="../_kit/mcbot.css">
<style>
  .stages { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin-bottom: 20px; }
  .stage b { display: block; font-size: 22px; font-weight: 650; }
  form.row input { flex: 1; min-width: 0; }
  td .muted { display: block; }
</style></head>
<body>
  <h1>CRM</h1>
  <div class="stages" id="stages"></div>
  <form class="row" id="add">
    <input name="name" placeholder="Name" required>
    <input name="company" placeholder="Company">
    <select name="stage"><option>Lead</option><option>Proposal</option><option>Customer</option></select>
    <button class="primary">Add</button>
  </form>
  <h2>People</h2>
  <table><thead><tr><th>Name</th><th>Stage</th><th>Value</th><th></th></tr></thead><tbody id="rows"></tbody></table>
  <p class="muted" id="said"></p>
<script src="../_kit/mcbot.js"></script>
<script>
  let contacts = [];
  const money = (n) => n ? "$" + n.toLocaleString() : "–";
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => "&#" + c.charCodeAt(0) + ";");
  function draw() {
    const by = (s) => contacts.filter((c) => c.stage === s);
    document.getElementById("stages").innerHTML = ["Lead", "Proposal", "Customer"].map((s) =>
      '<div class="card stage"><span class="muted">' + s + 's</span><b>' + by(s).length + '</b><span class="muted">' + money(by(s).reduce((n, c) => n + (c.value || 0), 0)) + '</span></div>').join("");
    document.getElementById("rows").innerHTML = contacts.map((c, i) =>
      '<tr><td>' + esc(c.name) + '<span class="muted">' + esc(c.company) + '</span></td><td><span class="pill">' + esc(c.stage) + '</span></td><td>' + money(c.value) +
      '</td><td><button data-i="' + i + '">Draft a follow-up</button></td></tr>').join("");
  }
  async function load() { contacts = (await mcbot.data.get("contacts")) || []; draw(); }
  document.getElementById("add").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    contacts.push({ name: f.get("name"), company: f.get("company"), stage: f.get("stage"), value: 0, next: "" });
    await mcbot.data.set("contacts", contacts);
    e.target.reset();
    draw();
    mcbot.toast("Saved");
  });
  document.getElementById("rows").addEventListener("click", async (e) => {
    const i = e.target.dataset && e.target.dataset.i;
    if (i === undefined) return;
    const c = contacts[Number(i)];
    const agents = await mcbot.agents();
    const said = document.getElementById("said");
    said.textContent = "Asking " + agents[0].name + "…";
    const a = await mcbot.ask(agents[0].name, "Draft a two-line follow-up email to " + c.name + " at " + c.company + " (" + c.stage + "). Next step: " + (c.next || "none") + ".");
    said.textContent = a.text;
  });
  load();
</script>
</body></html>
`;

/** The page as the demo draws it: the kit inline instead of from the engine. */
export function demoAppPage(): string {
  return APP_HTML
    .replace('<link rel="stylesheet" href="../_kit/mcbot.css">', `<style>${APP_KIT_CSS}</style>`)
    .replace('<script src="../_kit/mcbot.js"></script>', `<script>${APP_KIT_JS}</script>`);
}

/** The files of the demo's app, as the shared files folder shows them. */
export const DEMO_APP_FILES: Record<string, string> = {
  "apps/crm/app.json": `${JSON.stringify({ name: DEMO_APP.name, icon: DEMO_APP.icon, description: DEMO_APP.description }, null, 2)}\n`,
  "apps/crm/index.html": APP_HTML,
  "apps/crm/data/contacts.json": `${JSON.stringify(DEMO_APP_DATA.contacts, null, 2)}\n`,
};
