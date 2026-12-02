/**
 * Hermes loads plugins when its gateway starts. A plugin turned on in McBot's Plugins pane restarts the
 * gateway (`POST /api/plugins/act`), but one an agent writes into its own `plugins/` folder, installs or
 * turns on itself (`hermes plugins …` in its terminal) would wait for some later restart, and the agent
 * would say its plugin is there while nothing loads it. This notices those changes (a plugin folder's
 * manifest, or `plugins:` in config.yaml) every few seconds, and the engine restarts the gateway before the
 * next run (`Runner.markGatewayStale`, McBot's own root only).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

/** What decides which plugins a profile's gateway loads, as one string: their manifests and `plugins:`. */
export function pluginState(profileDir: string): string {
  const parts: string[] = [];
  try {
    for (const name of readdirSync(join(profileDir, "plugins")).sort()) {
      if (name.startsWith(".")) continue;
      for (const manifest of ["plugin.yaml", "plugin.yml"]) {
        try {
          const st = statSync(join(profileDir, "plugins", name, manifest));
          parts.push(`${name}:${st.size}:${Math.round(st.mtimeMs)}`);
        } catch {
          // no manifest of this name
        }
      }
    }
  } catch {
    // no plugins folder
  }
  try {
    const cfg = parse(readFileSync(join(profileDir, "config.yaml"), "utf8"), { version: "1.1" }) as { plugins?: unknown } | null;
    parts.push(JSON.stringify(cfg?.plugins ?? null));
  } catch {
    parts.push("-");
  }
  return parts.join("|");
}

export class PluginWatch {
  private last = new Map<string, string>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly root: string,
    /** The compiled agents' profile names, now. */
    private readonly profiles: () => Promise<readonly string[]>,
    /** A profile's plugins changed since the last look (never on the first look). */
    private readonly onChange: (profile: string) => void,
  ) {}

  async tick(): Promise<void> {
    for (const name of await this.profiles()) {
      const now = pluginState(join(this.root, "profiles", name));
      const before = this.last.get(name);
      this.last.set(name, now);
      if (before !== undefined && before !== now) this.onChange(name);
    }
  }

  start(everyMs = 4000): void {
    this.timer ??= setInterval(() => void this.tick().catch(() => undefined), everyMs);
    this.timer.unref?.();
    void this.tick().catch(() => undefined);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
