import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PluginWatch, pluginState } from "./pluginWatch";

describe("PluginWatch", () => {
  it("notices a plugin an agent wrote or turned on, never on the first look", async () => {
    const root = mkdtempSync(join(tmpdir(), "mcbot-plugins-"));
    const profile = join(root, "profiles", "lead");
    mkdirSync(profile, { recursive: true });
    writeFileSync(join(profile, "config.yaml"), "model:\n  default: x\n");
    const changed: string[] = [];
    const watch = new PluginWatch(root, async () => ["lead"], (p) => changed.push(p));
    await watch.tick();
    await watch.tick();
    expect(changed).toEqual([]);

    mkdirSync(join(profile, "plugins", "crm"), { recursive: true });
    writeFileSync(join(profile, "plugins", "crm", "plugin.yaml"), "name: crm\n");
    await watch.tick();
    expect(changed).toEqual(["lead"]);

    writeFileSync(join(profile, "config.yaml"), "model:\n  default: x\nplugins:\n  enabled:\n    - crm\n");
    await watch.tick();
    expect(changed).toEqual(["lead", "lead"]);
    // Anything else in config.yaml is not about plugins.
    writeFileSync(join(profile, "config.yaml"), "model:\n  default: y\nplugins:\n  enabled:\n    - crm\n");
    await watch.tick();
    expect(changed).toHaveLength(2);
  });

  it("reads a profile without plugins or a config", () => {
    expect(pluginState(join(tmpdir(), "no-such-profile"))).toBe("-");
  });
});
