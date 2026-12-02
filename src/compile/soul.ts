import { briefHasContent, type AgentData, type Brief } from "../contracts/graph";
import { canonicalText } from "./text";

/** The brief's fields as SOUL.md labels them, in this order (src/harness/read.ts reads them back). */
export const BRIEF_LABELS: readonly [keyof Brief, string][] = [
  ["who", "Who"], ["what", "What we do"], ["offer", "Offer"], ["customers", "Customers"], ["goals", "Goals now"],
  ["voice", "Voice"], ["channels", "Channels"], ["sales", "How we sell"], ["links", "Links"], ["notes", "Notes"],
];
export const KNOWLEDGE_HEAD = "## Shared knowledge";
export const KNOWLEDGE_INTRO = "Every agent on this team knows this. Use it in all your work.";

/** The board's brief as SOUL.md's "Shared knowledge" section, or null when it says nothing. */
export function renderKnowledge(brief: Brief | undefined): string | null {
  if (!brief || !briefHasContent(brief)) return null;
  const lines = BRIEF_LABELS.filter(([k]) => brief[k].trim()).map(([k, label]) => `**${label}:** ${brief[k].trim()}`);
  return [KNOWLEDGE_HEAD, KNOWLEDGE_INTRO, lines.join("\n")].join("\n\n");
}

export const WHERE_HEAD = "## Where you work";
export const WHERE_INTRO =
  "You are an agent in McBot Studio, a desktop app where people build a team of AI agents on a board and work with them. Hermes Agent runs you. People set your model, tools and team on the board; you can't change them.";
/**
 * Every agent: a chat turn ends with its answer. Without this an agent says "I'm working on it" and
 * nothing is (src/harness/read.ts drops it with the section; older SOUL.md files without it still read).
 */
export const WHERE_TURN =
  "Your turn ends with your answer: say what you did and what came of it. Never say you are working on something in the background; nothing runs after your answer unless you set it up, such as a task or a schedule.";
/** The skill that explains McBot (compile/mcbotGuide.ts), named in the section when the agent can load skills. */
export const GUIDE_POINTER = "For questions about McBot itself (its views, Learn, Share, Cost, settings), or to build an app inside it, load the `mcbot-studio` skill.";
/** The pointer SOUL.md files compiled before apps carry (src/harness/read.ts still drops it). */
export const GUIDE_POINTER_V1 = "For questions about McBot itself (its views, Learn, Share, Cost, settings), load the `mcbot-studio` skill.";

/**
 * What an agent's harness says about it, for its "Where you work" section. Only what Hermes' own files
 * hold (config.yaml), so the board read back from them compiles to the same SOUL.md.
 */
export interface WhereFacts {
  /** Its models, main first: the model id and where it runs ("on this computer", "through OpenRouter"). */
  models: readonly { model: string; where: string }[];
  /** Its tools by the id it calls them with (mcp__<id>__…), then its makers ("Image maker (OpenRouter)"). */
  tools: readonly string[];
  /** Whether it can load skills, so the guide is named only when it can be read. */
  skills: boolean;
}

/** The "Where you work" section: McBot, and the agent's own harness as the board sets it. */
export function renderWhere(f: WhereFacts): string {
  const facts: string[] = [];
  const models = f.models.filter((m) => m.model.trim());
  if (models.length) {
    const [main, ...backups] = models;
    facts.push(`- **Model:** \`${main!.model}\` ${main!.where}${backups.length ? `; if it can't answer: ${backups.map((m) => `\`${m.model}\` ${m.where}`).join(", then ")}` : ""}.`);
  }
  if (f.tools.length) facts.push(`- **Tools from the board:** ${f.tools.join(", ")}.`);
  return [WHERE_HEAD, WHERE_INTRO, WHERE_TURN, ...(facts.length ? [facts.join("\n")] : []), ...(f.skills ? [GUIDE_POINTER] : [])].join("\n\n");
}

/**
 * The "Team" paragraph: how to hand work out, and what happens then (engine/teamWork.ts brings the results
 * back to the lead's chat). It opens with the sentence src/harness/read.ts recognizes.
 */
export const TEAM_TEXT =
  "You can hand work to these agents. Give each piece to the one it fits as a task with `kanban_create` (assignee: their ID; a body that says what done looks like and what to give back). Each works on it in a session of its own, and McBot shows that work as it happens. When everything you handed out is settled, McBot brings the results back to you in this chat: then bring them together for the person.";

/**
 * <profile>/SOUL.md — injected verbatim as slot #1 of the system prompt
 * (website/docs/user-guide/which-file-does-what.md), so it carries no McBot
 * header: every byte here reaches the model.
 *
 * A board with a brief gives every agent a "Shared knowledge" section after its
 * own text (renderKnowledge). With `where`, every agent then learns where it works
 * (renderWhere): McBot, its models and its tools. An agent with hand-off edges also gets a "Team"
 * section, always last: who it can give work to, by profile ID, which is the `assignee` of Hermes' `kanban_create` tool
 * (tools/kanban_tools_schemas.py). Its tasks then run as those agents.
 */
export function renderSoul(agent: AgentData, team: readonly AgentData[] = [], brief?: Brief, where?: WhereFacts): string {
  const title = agent.displayName.trim() || agent.name;
  const about = agent.description.trim();
  const own = agent.soul.trim() ? agent.soul.trim() : about ? `# ${title}\n\n${about}` : `# ${title}`;
  const knowledge = renderKnowledge(brief);
  if (team.length === 0 && !knowledge && !where) return canonicalText(agent.soul.trim() ? agent.soul : own);
  const lines = team.map((t) => {
    const name = t.displayName.trim();
    const what = t.description.trim();
    return `- \`${t.name}\`${name && name !== t.name ? ` (${name})` : ""}${what ? `: ${what}` : ""}`;
  });
  // The agent's own text, then what the whole team knows, then where it works, then (always last) who it hands work to.
  return canonicalText([
    own,
    ...(knowledge ? [knowledge] : []),
    ...(where ? [renderWhere(where)] : []),
    ...(team.length ? [
      "## Team",
      TEAM_TEXT,
      lines.join("\n"),
    ] : []),
  ].join("\n\n"));
}
