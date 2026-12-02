/**
 * An app's icon (engine/apps.ts): its icon.svg drawn as a one-colour glyph, like the rail's own icons (a mask
 * of the SVG, filled with the text colour, so an agent's drawing never runs as a page), else its emoji or
 * letter. The SVG comes through the engine's API and becomes a blob: address, which McBot's window allows.
 */
import { useEffect, useState } from "react";
import type { AppInfo } from "../../contracts/api";
import { engine } from "./engine";

const glyphs = new Map<string, Promise<string | null>>();
function glyphUrl(app: AppInfo): Promise<string | null> {
  const key = `${app.id}:${app.updatedAt}`;
  let p = glyphs.get(key);
  if (!p) {
    p = engine.appIcon(app.id).then((r) => URL.createObjectURL(new Blob([r.svg], { type: "image/svg+xml" }))).catch(() => null);
    glyphs.set(key, p);
  }
  return p;
}

export function AppIcon({ app, size = 16 }: { app: AppInfo; size?: number }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!app.glyph) return undefined;
    let alive = true;
    void glyphUrl(app).then((u) => { if (alive) setUrl(u); });
    return () => { alive = false; };
  }, [app]);
  if (app.glyph && url) {
    return <span className="app-glyph" aria-hidden style={{ width: size, height: size, WebkitMaskImage: `url(${url})`, maskImage: `url(${url})` }} />;
  }
  return <span className="app-emoji" aria-hidden style={{ width: size, height: size, fontSize: Math.round(size * 0.82) }}>{app.icon}</span>;
}
