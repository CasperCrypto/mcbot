/**
 * An app an agent built inside McBot (engine/apps.ts), in a sandboxed frame: it runs its own scripts, but
 * has no McBot origin and no network, so everything it does goes through `window.mcbot` (engine/appKit.ts),
 * a postMessage bridge answered here, only for that frame: its own data, the board's agents (ask one and
 * get the answer: the run shows in that agent's chat like any other), a notice. "Change it" sends an agent
 * the request with where the app lives; the frame reloads when its files change.
 */
import { FolderOpen, RotateCw, ArrowUp } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { AppInfo } from "../../contracts/api";
import type { AgentNode } from "../../contracts/graph";
import { runAgent } from "../actions";
import { AppIcon } from "../lib/appIcon";
import { DEMO, ENGINE_HTTP, engine } from "../lib/engine";
import { Picker } from "../Picker";
import { agentOptions } from "../lib/agentOptions";
import { useBoard } from "../state/board";
import { useApp } from "../state/store";
import { Empty } from "../ui";

/** What an app may ask McBot (engine/appKit.ts). */
type Call = { mcbot: 1; id: number; op: string; args?: Record<string, unknown> };
const KEY_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
/** How long an app waits for an agent's answer, and for a busy agent to be free. */
const ASK_WAIT_MS = 15 * 60_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function AppFrame({ app, base, agents }: { app: AppInfo; base: string; agents: AgentNode[] }) {
  const { boardId } = useBoard();
  const frame = useRef<HTMLIFrameElement>(null);
  const [page, setPage] = useState<string | null>(null);
  // The demo has no engine to serve an app: its page is drawn straight into the frame.
  useEffect(() => {
    if (!DEMO) return;
    let alive = true;
    void engine.appPage(app.id).then((p) => { if (alive) setPage(p); });
    return () => { alive = false; };
  }, [app.id, app.updatedAt]);

  useEffect(() => {
    const find = (who: unknown) => {
      const w = String(who ?? "").trim().toLowerCase();
      return agents.find((a) => [a.id, a.data.name, a.data.displayName].some((n) => n && n.toLowerCase() === w)) ?? null;
    };
    const handle = async (c: Call): Promise<unknown> => {
      const args = c.args ?? {};
      switch (c.op) {
        case "data.get": {
          if (!KEY_RE.test(String(args.key))) throw new Error("A key is letters, digits, - and _");
          return (await engine.appData(app.id, String(args.key))).value;
        }
        case "data.set": {
          if (!KEY_RE.test(String(args.key))) throw new Error("A key is letters, digits, - and _");
          await engine.saveAppData(app.id, String(args.key), args.value ?? null);
          return true;
        }
        case "data.list":
          return (await engine.appKeys(app.id)).keys;
        case "agents":
          return agents.map((a) => ({ id: a.id, name: a.data.displayName || a.data.name, profile: a.data.name, description: a.data.description }));
        case "ask": {
          const agent = find(args.agent) ?? (agents.length === 1 ? agents[0]! : null);
          if (!agent) throw new Error(`No agent called ${String(args.agent)} on this board`);
          const prompt = String(args.prompt ?? "").trim().slice(0, 20_000);
          if (!prompt) throw new Error("Ask something");
          // One at a time per agent: wait while it works on something else.
          const busy = () => Object.values(useApp.getState().runs).some((r) => r.agentNodeId === agent.id && r.status === "running") || useApp.getState().starting[agent.id];
          for (const end = Date.now() + ASK_WAIT_MS; busy() && Date.now() < end;) await sleep(500);
          const runId = await runAgent(boardId, agent.id, `${prompt}\n\n(Asked by the McBot app "${app.name}".)`);
          if (!runId) throw new Error(`${agent.data.displayName || agent.data.name} couldn't start`);
          for (const end = Date.now() + ASK_WAIT_MS; Date.now() < end; await sleep(400)) {
            const r = useApp.getState().runs[runId];
            if (r && r.status !== "running") return { status: r.status, text: r.text || r.error || "" };
          }
          throw new Error("No answer in time");
        }
        case "toast":
          useApp.getState().toast({ kind: "info", text: `${app.name}: ${String(args.text ?? "").slice(0, 200)}` });
          return true;
        case "openChat": {
          const agent = find(args.agent);
          if (!agent) throw new Error(`No agent called ${String(args.agent)}`);
          useApp.getState().openChat(agent.id);
          return true;
        }
        default:
          throw new Error(`McBot has no ${c.op}`);
      }
    };
    const onMessage = (e: MessageEvent) => {
      const win = frame.current?.contentWindow;
      // Only this app's frame, and only the bridge's own calls.
      if (!win || e.source !== win) return;
      const c = e.data as Call;
      if (!c || c.mcbot !== 1 || typeof c.id !== "number" || typeof c.op !== "string") return;
      void handle(c).then(
        (result) => win.postMessage({ mcbot: 1, id: c.id, ok: true, result }, "*"),
        (err: unknown) => win.postMessage({ mcbot: 1, id: c.id, ok: false, error: String((err as Error).message ?? err) }, "*"),
      );
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [app.id, app.name, agents, boardId]);

  const sandbox = "allow-scripts allow-forms allow-modals allow-downloads";
  if (DEMO) return page === null ? <div className="app-frame skeleton" /> : <iframe ref={frame} className="app-frame" title={app.name} sandbox={sandbox} srcDoc={page} data-testid="app-frame" />;
  return <iframe ref={frame} key={app.updatedAt} className="app-frame" title={app.name} sandbox={sandbox} src={`${ENGINE_HTTP}${base}/${app.id}/index.html?v=${app.updatedAt}`} data-testid="app-frame" />;
}

/** "Change it": a request to an agent, with where the app lives, so it changes the app itself. */
function ChangeIt({ app, agents }: { app: AppInfo; agents: AgentNode[] }) {
  const { boardId } = useBoard();
  const [text, setText] = useState("");
  const [who, setWho] = useState<string | null>(null);
  const agent = agents.find((a) => a.id === who) ?? agents[0] ?? null;
  const send = async (e: FormEvent) => {
    e.preventDefault();
    const request = text.trim();
    if (!request || !agent) return;
    setText("");
    const runId = await runAgent(boardId, agent.id, `Change the McBot app "${app.name}" (the folder apps/${app.id}/ in McBot's shared files): ${request}`);
    if (runId) useApp.getState().toast({ kind: "ok", text: `Sent to ${agent.data.displayName || agent.data.name}`, action: { label: "Open chat", run: () => useApp.getState().openChat(agent.id) } });
    else setText(request);
  };
  if (!agent) return null;
  return (
    <form className="app-change" onSubmit={(e) => void send(e)}>
      <input value={text} onChange={(e) => setText(e.target.value)} placeholder={`Ask ${agent.data.displayName || agent.data.name} to change it…`} aria-label="Change this app" data-testid="app-change" />
      {agents.length > 1 && <Picker value={agent.id} options={agentOptions(agents)} onChange={setWho} label="Agent" />}
      <button className="send" aria-label="Send" disabled={!text.trim()}><ArrowUp size={14} /></button>
    </form>
  );
}

export function AppView() {
  const { graph } = useBoard();
  const id = useApp((s) => s.openApp);
  const apps = useApp((s) => s.apps);
  const base = useApp((s) => s.appsBase);
  const [reload, setReload] = useState(0);
  const agents = useMemo(() => graph.nodes.filter((n): n is AgentNode => n.kind === "agent"), [graph]);
  const app = apps.find((a) => a.id === id) ?? null;
  if (!app) return <section className="main flush-left"><Empty title="This app isn't here">Agents build apps in the shared files' apps folder.</Empty></section>;
  return (
    <section className="main flush-left app-view" data-testid="app-view">
      <header className="app-head">
        <AppIcon app={app} size={18} />
        <h1 data-tip={app.description || undefined}>{app.name}</h1>
        <span className="grow" />
        <ChangeIt app={app} agents={agents} />
        <button className="icon-btn" aria-label="Reload" data-tip="Reload" onClick={() => setReload((n) => n + 1)}><RotateCw size={15} /></button>
        {!DEMO && <button className="icon-btn" aria-label="Its files" data-tip="Its files" onClick={() => useApp.getState().setTab("files")}><FolderOpen size={15} /></button>}
      </header>
      <AppFrame key={`${app.id}-${reload}`} app={app} base={base} agents={agents} />
    </section>
  );
}
