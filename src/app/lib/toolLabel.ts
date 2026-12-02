/** Hermes' task-board tools (tools/kanban_tools.py), in the words the app uses for them. */
const KANBAN: Record<string, string> = {
  kanban_create: "Handed off",
  kanban_show: "Checked a task",
  kanban_list: "Looked at the tasks",
  kanban_comment: "Commented on a task",
  kanban_complete: "Finished the task",
  kanban_block: "Asked for help",
  kanban_unblock: "Unblocked a task",
  kanban_heartbeat: "Still working",
  kanban_request_review: "Asked for a review",
  kanban_request_changes: "Asked for changes",
  kanban_link: "Linked tasks",
  kanban_schedule: "Scheduled a task",
  kanban_attach: "Attached a file",
  kanban_attach_url: "Attached a link",
  kanban_attachments: "Read a task's files",
};

/** "mcp__docs__search" → "Docs: search"; "web_search" → "Web search". The raw name is in the tooltip. */
export function toolLabel(tool: string): string {
  if (KANBAN[tool]) return KANBAN[tool];
  const words = (s: string) => s.replace(/[_-]+/g, " ").trim();
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const m = /^mcp__(.+?)__(.+)$/.exec(tool);
  return m ? `${cap(words(m[1]!))}: ${words(m[2]!)}` : cap(words(tool));
}
