/**
 * What McBot gives every app (engine/apps.ts), served at /apps/<token>/_kit/:
 *
 * - mcbot.js: `window.mcbot`, the only way an app reaches McBot (its frame has no network). Each call is a
 *   postMessage to McBot's window (src/app/views/AppView.tsx), which answers it:
 *     mcbot.data.get(key) / set(key, value) / remove(key) / list()   this app's own JSON documents
 *     mcbot.agents()                                                 the board's agents: {id, name, description}
 *     mcbot.ask(agent, prompt)                                       a message to an agent; resolves to {status, text}
 *     mcbot.toast(text), mcbot.openChat(agent)
 * - mcbot.css: McBot's look (dark, system font, quiet fields and a light main button), so an app sits on
 *   McBot's glass like one of its own views. Its classes: .card, .row, .grid, .muted, .btn, .btn.primary,
 *   .pill, table, input, select, textarea.
 */
export const APP_KIT_JS = `/* McBot app kit: window.mcbot, a bridge to McBot (this frame has no network). */
(() => {
  if (window.mcbot) return;
  let seq = 0;
  const waiting = new Map();
  addEventListener("message", (e) => {
    if (e.source !== parent) return;
    const m = e.data;
    if (!m || m.mcbot !== 1 || !waiting.has(m.id)) return;
    const w = waiting.get(m.id);
    waiting.delete(m.id);
    if (m.ok) w.resolve(m.result); else w.reject(new Error(m.error || "McBot said no"));
  });
  const call = (op, args) => new Promise((resolve, reject) => {
    const id = ++seq;
    waiting.set(id, { resolve, reject });
    parent.postMessage({ mcbot: 1, id, op, args: args || {} }, "*");
  });
  window.mcbot = {
    data: {
      get: (key) => call("data.get", { key }),
      set: (key, value) => call("data.set", { key, value }),
      remove: (key) => call("data.set", { key, value: null }),
      list: () => call("data.list"),
    },
    agents: () => call("agents"),
    ask: (agent, prompt) => call("ask", { agent, prompt }),
    toast: (text) => call("toast", { text: String(text) }),
    openChat: (agent) => call("openChat", { agent }),
  };
  document.documentElement.classList.add("mcbot");
})();
`;

export const APP_KIT_CSS = `/* McBot app kit: McBot's look for an app. */
:root { color-scheme: dark; --text: #ececf1; --text-2: #b4b5c0; --text-3: #8f909c; --line: rgba(255,255,255,0.08);
  --field: rgba(255,255,255,0.06); --field-hover: rgba(255,255,255,0.09); --accent: #0a84ff; --ok: #8fd3b0; --warn: #e9c68a; --fail: #f2a09a;
  --r: 10px; font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, system-ui, sans-serif; }
html, body { margin: 0; background: transparent; color: var(--text); }
body { padding: 24px 32px; -webkit-font-smoothing: antialiased; }
h1 { font-size: 22px; font-weight: 650; letter-spacing: -0.01em; margin: 0 0 16px; }
h2 { font-size: 15px; font-weight: 600; margin: 24px 0 10px; }
p, .muted { color: var(--text-2); } .muted { font-size: 13px; }
a { color: var(--accent); }
.row { display: flex; align-items: center; gap: 10px; } .grid { display: grid; gap: 12px; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); }
.card { padding: 14px 16px; border-radius: 14px; background: rgba(255,255,255,0.035); box-shadow: inset 0 0 0 1px var(--line); }
input, select, textarea { font: inherit; color: var(--text); background: var(--field); border: 0; border-radius: var(--r); padding: 8px 12px; outline: none; }
input:hover, select:hover, textarea:hover { background: var(--field-hover); }
input:focus-visible, select:focus-visible, textarea:focus-visible, button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.btn, button { font: inherit; font-size: 13px; font-weight: 550; color: var(--text); background: var(--field); border: 0; border-radius: var(--r); padding: 7px 14px; cursor: pointer; }
.btn:hover, button:hover { background: var(--field-hover); }
.btn.primary, button.primary { background: #f2f2f5; color: #111; }
.btn.primary:hover, button.primary:hover { background: #fff; }
.pill { display: inline-flex; align-items: center; gap: 6px; padding: 2px 10px; border-radius: 999px; background: var(--field); font-size: 12px; color: var(--text-2); }
table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
th { text-align: left; font-size: 12px; font-weight: 600; color: var(--text-3); padding: 8px 10px; }
td { padding: 10px; border-top: 1px solid var(--line); }
tr:hover td { background: rgba(255,255,255,0.025); }
`;
