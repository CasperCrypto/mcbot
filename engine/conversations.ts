/**
 * Which conversation an agent's chat continues. Hermes' runs API keeps one conversation per
 * `X-Hermes-Session-Key` (gateway/platforms/api_server.py `_parse_session_key_header`,
 * `_declared_conversation_session`): every run sent with the same key continues the same session, its
 * history loaded and compressed by Hermes as in any chat app. Without a key each run is a session of its
 * own, and the agent forgot everything said before (and the work it handed out).
 *
 * One conversation per agent on a board, shared by the host and teammates (they see the same thread);
 * a guest (Can chat) has their own. "New chat" moves the agent to the next one
 * (<workspace>/conversations.json keeps how many each agent has had).
 */
import { atomicWrite, readTextOrNull } from "./fsutil";

/** Hermes refuses keys over 256 characters (api_server.py `_MAX_SESSION_HEADER_LEN`) and control characters. */
const SAFE = /[^A-Za-z0-9_.:-]/g;

export function conversationKey(boardId: string, agentNodeId: string, round: number, guestId?: string): string {
  const parts = ["mcbot", boardId, agentNodeId, ...(round > 0 ? [`c${round}`] : []), ...(guestId ? ["guest", guestId] : [])];
  return parts.map((p) => p.replace(SAFE, "_")).join(":").slice(0, 256);
}

export class Conversations {
  private rounds: Record<string, number> | null = null;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly file: string) {}

  private async load(): Promise<Record<string, number>> {
    if (this.rounds) return this.rounds;
    try {
      const saved = JSON.parse((await readTextOrNull(this.file)) ?? "{}") as unknown;
      this.rounds = saved && typeof saved === "object" && !Array.isArray(saved)
        ? Object.fromEntries(Object.entries(saved as Record<string, unknown>).filter((e): e is [string, number] => typeof e[1] === "number" && Number.isInteger(e[1]) && e[1] >= 0))
        : {};
    } catch {
      this.rounds = {};
    }
    return this.rounds;
  }

  /** The conversation this agent's chat is in now (a guest's own when `guestId` is given). */
  async key(boardId: string, agentNodeId: string, guestId?: string): Promise<string> {
    const rounds = await this.load();
    return conversationKey(boardId, agentNodeId, rounds[`${boardId}/${agentNodeId}`] ?? 0, guestId);
  }

  /** Start a new conversation with this agent: the next message begins with nothing said before. */
  fresh(boardId: string, agentNodeId: string): Promise<string> {
    const next = this.chain.then(async () => {
      const rounds = await this.load();
      const id = `${boardId}/${agentNodeId}`;
      rounds[id] = (rounds[id] ?? 0) + 1;
      await atomicWrite(this.file, `${JSON.stringify(rounds, null, 2)}\n`);
      return conversationKey(boardId, agentNodeId, rounds[id]!);
    });
    this.chain = next.catch(() => undefined);
    return next;
  }
}
