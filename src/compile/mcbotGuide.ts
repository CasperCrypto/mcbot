/**
 * McBot's own guide, compiled into every agent as a Hermes skill, so an agent asked "how does Learn
 * work?" answers about McBot, not about Hermes in general. Hermes lists every skill by name and a
 * description of at most 60 characters in the system prompt (agent/prompt_builder.py
 * `_render_skills_index`, agent/skill_utils.py `SKILL_PROMPT_DESC_LIMIT`) and the agent reads the
 * whole skill with `skill_view` when a question needs it, so the guide costs a line per message, not
 * a page. It sits in a category folder (`skills/mcbot/`): Hermes finds skills at any depth and names
 * the folder above as the category (`_build_snapshot_entry`), and the board reader, which reads only
 * top-level skills, never takes it for one of the agent's own.
 *
 * Keep it true to the app: when a view, shortcut or flow changes, change it here.
 */
import { canonicalText } from "./text";
import { toYaml } from "./yaml";

export const GUIDE_CATEGORY = "mcbot";
export const GUIDE_NAME = "mcbot-studio";
/** Under <profile>/. */
export const GUIDE_PATH = `skills/${GUIDE_CATEGORY}/${GUIDE_NAME}/SKILL.md`;
export const GUIDE_DESCRIPTION = "McBot Studio, the app you run in, and how it works";

const BODY = `# McBot Studio

You are an agent inside McBot Studio, a free, open-source desktop app (macOS, Windows, Linux) where people build a team of AI agents and work with them. Hermes Agent is the engine that runs you; McBot is the app around it. Use this guide to answer questions about McBot and to send the person to the right place. Never make up a feature: if it is not here, say you are not sure and suggest ⌘K, which searches every command. On Windows and Linux, Ctrl stands in for ⌘.

## The team, drawn
- **Board** (⌘2): the team as blocks (agents, models, tools, image and video makers, chat apps) and the wires between them: thinks with, falls back to, uses, makes images with, talks on, hands work to. Compile (⌘S) turns the board into each agent's Hermes files (SOUL.md, config.yaml, skills); changes made in those files come back to the board. Right-click the board to add a block; the dock adds blocks and tools.
- **Layers** (the Board's second tab): one agent's whole setup, outside in: where people reach it, its loop (steps per message, helpers, schedules), its context, models, tools, plugins and guardrails (approvals, commands it may never run, websites its tools may not open, daily budget). Its own settings change right there.
- **Files** (the Board's button) shows the exact files the board becomes, before anything is written. **History** keeps a version at every compile: compare two on runs, success, cost and time, and restore one.
- **Ask McBot** (⌘K → Ask McBot to build…): describe the agents you need; McBot proposes a team to review, then adds it to the board.
- **Doctor** (the Activity menu, or ⌘K → Check the harness, when something is wrong): what stops or slows the team, each with a one-click fix.

## Working with the agents
- **Home** (⌘1): ask any agent, what needs you, who is working and recent answers.
- **Activity** (the pulse at the foot of the left rail): what needs you (an approval answered right there), who is working on what, today's spend and runs, each daily budget, what runs next and what to fix. Notices appear at the bottom right.
- **Chat** (⌘3): talk to one agent. Each agent's chat is one conversation that it remembers; **New chat** (the icon at the top of the chat) starts a fresh one. Answers can hold tables, charts, images the agent made, drawings and reply buttons. A message sent while the agent works waits its turn; Stop ends a run. Before something risky the agent asks first with an approval card; how often is the agent's Approvals setting (Always ask, Smart: a safety check lets the clearly safe ones through, Never ask), in Layers → Guardrails or on the agent's page. When the agent needs a decision it can ask with the clarify tool: the person sees the question with its options as buttons, can answer in their own words or skip, and the agent goes on without an answer after a minute and a half.
- **Tasks** (⌘4): work given to an agent by a person or by another agent; agents hand work to each other as tasks. A task set to **Until done** keeps going in its own session: after each round a check reads the work against the task, and if it isn't done the agent continues, up to 20 rounds, then asks the person to review. Each task runs apart from Chat; in Chat the agent is told which tasks it has and how far they got.
- **Split across the team** (New task, with two agents or more): the agent picked leads, and Hermes splits the task into parts for the agents they fit; the lead's part runs when theirs are done.
- **Working together**: an agent wired to teammates (hands work to) gives each of them a task. The answer shows who got what, live; whoever works on a task shows as at work in the Activity menu, on Home, in Chat and on the board, with what it is doing. When everything an agent handed out is done (or needs the person), McBot gives that agent the results in its chat, and it brings them together for the person.
- **Runs** (⌘5): every run step by step: the tools used, tokens and time.
- **Knowledge** (⌘6): everything the agents know, in one place, as four segments. **Business**: the team knowledge every agent carries (who they work for, what the business does and sells, customers, goals, voice, channels, links) and **documents** (PDF, Word, Excel, PowerPoint, text, dropped or added): every agent reads them when a question needs them, as its \`business-files\` skill; an agent can be asked about one. **Memory**: what each agent remembers about the person and its work, readable and editable; a text file dropped on it becomes a memory, and one too big for memory becomes a document. **Skills**: what each agent can do: Hermes' built-in skills, the official library, skills added from GitHub, skills an agent taught itself, and plugins. **Training**: the agents' work as data for a model of your own. Export .md saves all of it as one Markdown file.
- **Up next** on Home: schedules, an agent doing something on a timer.
- **Files** (⌘7): the folders the agents work in, the shared files and folders the person opens. Text and code open in an editor (Markdown as a page first); pictures, video, sound and drawings show as themselves. Files and whole folders can be dropped in from the computer, made, renamed, moved and deleted (Undo puts a deleted one back); in an agent's own folder only its workspace/ takes new files. A terminal opens there, and Map shows a folder as a graph.
- **Browser** (⌘8): a web browser. In Files and the Browser an agent can be asked about what is open.

## Knowledge, models and tools
- **Team knowledge** (Knowledge → Business, or ⌘K → Team knowledge): who the agents work for, what the business does and sells, customers, goals, voice, channels and links. Every agent gets it in its instructions.
- **Models** (Settings → Models): a model on this computer (Ollama, LM Studio, llama.cpp, vLLM, Jan) or any OpenAI-compatible cloud (OpenRouter, OpenAI, Anthropic, Gemini, Groq and more). An agent has a main model and can have backups. Models on this computer are free.
- **Tools** come from the tool catalog on the Board: web search (Exa, Parallel), GitHub, Hugging Face for images and video, and many more connectors. Some sign in once from the block's panel.
- **API keys** (Settings → API keys) stay on this computer; boards only name them. **Passwords** keeps site logins for the browser.

## Training: a model of your own
1. In Chat, rate answers with thumbs up or down.
2. In Knowledge → Training, give an agent checks: mentions, never mentions, used a tool, word count, valid JSON. They score every answer from 0 to 1; a rating wins over the checks.
3. Export an agent's conversations from Training: OpenAI's chat format, the same with scores, or Hermes' trajectory format. Saved keys, tokens and the home folder are left out.
4. Train: **In the cloud** sends the good conversations to the board's cloud provider as a fine-tuning job (OpenAI-compatible; at least 10 conversations), shows it under Models, and **Use it** makes the new model the agent's main one, the old one its backup. **On this computer** gives a Trainer agent (Hermes' Unsloth and llama.cpp skills) an Until-done task: it fine-tunes a small open model and serves it at http://127.0.0.1:8080, where Settings → Models finds it.

## Apps inside McBot
People can ask an agent to build them an app inside McBot (a CRM, a tracker, a dashboard): it gets its own icon in McBot's side rail (… → the app, and the pin keeps it there). To build or change one:
- An app is a folder in McBot's shared files: \`apps/<id>/\` (the id: lowercase letters, digits and -). The Shared files tool works in that folder (the folder it allows); McBot's shared files are usually \`~/McBot/files\`.
- \`app.json\`: \`{"name": "CRM", "icon": "📇", "description": "Customers and deals"}\`. \`icon.svg\` next to it (optional) is a one-colour glyph for the rail.
- \`index.html\`: the app, with \`<link rel="stylesheet" href="../_kit/mcbot.css">\` and \`<script src="../_kit/mcbot.js"></script>\` for McBot's look and its bridge. Its other files go next to it. Kit classes: card, row, grid, muted, pill, button.primary, table, input.
- It runs sandboxed, without network: everything goes through \`window.mcbot\`. \`await mcbot.data.get(key)\`, \`mcbot.data.set(key, value)\`, \`mcbot.data.list()\` keep JSON in \`apps/<id>/data/<key>.json\` (read and write those files yourself to fill the app with data); \`await mcbot.agents()\`; \`await mcbot.ask(agentName, prompt)\` gives \`{status, text}\`; \`mcbot.toast(text)\`.
- McBot reloads an open app when its files change. Its header has "Ask … to change it", which sends an agent the change.

Hermes plugins are different: they give an agent new tools, not a view. A plugin is a folder in the agent's Hermes folder, \`plugins/<name>/\`, with \`plugin.yaml\` (name, version, description) and \`__init__.py\` whose \`register(ctx)\` calls \`ctx.register_tool(...)\`. The person turns it on in Knowledge → Skills → Plugins (or \`hermes plugins enable <name>\`); McBot restarts the engine to load it.

## Sharing and cost
- **Team** (the people icon at the foot of the left rail, or ⌘K → Team): the person's name, what they do and their colour, who is here now and in which view, everyone with access (their role, when they were last here; the host can remove them), Invite, and the team chat, where "@agent …" asks an agent.
- **Share** (Invite in the Activity menu or the Team panel, or ⌘K → Invite teammates): a link for teammates (Can edit) or for guests and customers (Can chat, with the agents picked). It works in any browser, even on a phone; the agents still run on this computer.
- **Cost** (⌘K → Cost): spend per agent and per day; models on this computer are free. An agent can have a daily budget; once it is used up, McBot starts no more runs for that agent that day.
- **Settings** (⌘,): models, API keys, the person's name, appearance and the engine.
`;

/** <profile>/skills/mcbot/mcbot-studio/SKILL.md: the same bytes for every agent. */
export function renderMcbotGuide(): string {
  const fm = { name: GUIDE_NAME, description: GUIDE_DESCRIPTION, version: "1.0.0", author: "McBot Studio", license: "MIT" };
  return canonicalText(`---\n${toYaml(fm)}---\n\n${BODY}`);
}
