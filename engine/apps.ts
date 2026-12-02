/**
 * McBot apps: small web apps that agents (or people) build inside McBot, each with its own icon in the
 * rail. One folder per app in the shared files folder, so every agent with the Shared files tool (or its own
 * file tools) can make and change one, and the person sees it in Files too:
 *
 *   <workspace>/files/apps/<id>/app.json     {"name": "CRM", "icon": "📇", "description": "Customers and deals"}
 *                                 index.html   the app (any other files next to it: scripts, styles, images)
 *                                 icon.svg     optional: a one-colour glyph for the rail
 *                                 data/<key>.json  what the app keeps (through McBot, `mcbot.data`), agents read and write it too
 *
 * The engine serves an app at /apps/<token>/<id>/… (`token`: random per engine start, so another site can't
 * guess the address) to McBot's own window only (`frame-ancestors`), with a policy that sandboxes it: it runs
 * its scripts but has no McBot origin, no network (`connect-src 'none'`, no forms out, no top navigation).
 * Everything it does with McBot goes through `window.mcbot` (APP_KIT_JS), a postMessage bridge the window
 * answers (src/app/views/AppView.tsx): its own data, McBot's agents (ask one and get its answer), a notice.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { mkdir, readFile, readdir, rm, stat } from "node:fs/promises";
import { extname, join, relative, resolve, sep } from "node:path";
import type { AppInfo } from "../src/contracts/api";
import { atomicWrite } from "./fsutil";

export const APP_ID_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
export const APP_KEY_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
/** A data document's size, and how many one app keeps. */
export const APP_DATA_MAX_BYTES = 1_000_000;
export const APP_DATA_MAX_KEYS = 500;
/** An app's files the engine serves, one file at most this big. */
export const APP_FILE_MAX_BYTES = 20_000_000;


export class AppError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export const appsDir = (filesDir: string) => join(filesDir, "apps");

const clip = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");

/** The newest change under a folder (not deeper than a few levels, not data/). */
function newest(dir: string, depth = 0): number {
  let at = 0;
  try {
    for (const name of readdirSync(dir)) {
      if (name.startsWith(".") || (depth === 0 && name === "data")) continue;
      const p = join(dir, name);
      const st = statSync(p);
      at = Math.max(at, st.mtimeMs);
      if (st.isDirectory() && depth < 3) at = Math.max(at, newest(p, depth + 1));
    }
  } catch {
    // gone meanwhile
  }
  return Math.round(at);
}

/** Every app with a readable app.json and an index.html, by name. */
export function listApps(filesDir: string): AppInfo[] {
  const root = appsDir(filesDir);
  if (!existsSync(root)) return [];
  const out: AppInfo[] = [];
  for (const id of readdirSync(root)) {
    if (!APP_ID_RE.test(id)) continue;
    const dir = join(root, id);
    try {
      if (!statSync(dir).isDirectory() || !existsSync(join(dir, "index.html"))) continue;
      const manifest = JSON.parse(readFileSync(join(dir, "app.json"), "utf8")) as Record<string, unknown>;
      const name = clip(manifest.name, 40) || id;
      out.push({
        id, name,
        icon: [...clip(manifest.icon, 8)].slice(0, 2).join("") || name.charAt(0).toUpperCase(),
        description: clip(manifest.description, 200),
        glyph: existsSync(join(dir, "icon.svg")),
        updatedAt: newest(dir),
      });
    } catch {
      // no app.json, or not JSON: not an app (yet)
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

function appDir(filesDir: string, id: string): string {
  if (!APP_ID_RE.test(id)) throw new AppError(400, "That is not an app id");
  const dir = join(appsDir(filesDir), id);
  if (!existsSync(join(dir, "app.json"))) throw new AppError(404, `No app ${id}`);
  return dir;
}

/** A file of an app, for the frame: inside its folder, never a dotfile and never its data. Null when it isn't one. */
export function appFile(filesDir: string, id: string, path: string): { file: string; type: string } | null {
  if (!APP_ID_RE.test(id)) return null;
  const dir = resolve(appsDir(filesDir), id);
  const clean = decodeURIComponent(path || "index.html").replace(/\\/g, "/");
  if (!clean || clean.split("/").some((part) => !part || part.startsWith(".") || part === "..")) return null;
  if (clean === "data" || clean.startsWith("data/")) return null;
  const file = resolve(dir, clean);
  if (!file.startsWith(dir + sep)) return null;
  try {
    const st = statSync(file);
    if (!st.isFile() || st.size > APP_FILE_MAX_BYTES) return null;
  } catch {
    return null;
  }
  return { file, type: contentType(file) };
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2",
  ".ttf": "font/ttf", ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8", ".csv": "text/plain; charset=utf-8",
  ".mp3": "audio/mpeg", ".mp4": "video/mp4", ".webm": "video/webm", ".wasm": "application/wasm",
};
export const contentType = (file: string) => TYPES[extname(file).toLowerCase()] ?? "application/octet-stream";

/**
 * The policy every app page and file is served with. `sandbox`: its own origin is opaque whatever frames
 * it; scripts and forms run inside it; no network, no navigating McBot away, framed only by McBot's windows.
 */
export function appPolicy(self: string, frameAncestors: readonly string[]): string {
  const ancestors = frameAncestors.length ? frameAncestors.join(" ") : "'none'";
  return [
    "default-src 'none'",
    `script-src 'self' ${self} 'unsafe-inline' 'unsafe-eval'`,
    `style-src 'self' ${self} 'unsafe-inline'`,
    `img-src 'self' ${self} data: blob:`,
    `font-src 'self' ${self} data:`,
    `media-src 'self' ${self} data: blob:`,
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    `frame-ancestors ${ancestors}`,
    "sandbox allow-scripts allow-forms allow-modals allow-downloads",
  ].join("; ");
}

function docPath(filesDir: string, id: string, key: string): string {
  if (!APP_KEY_RE.test(key)) throw new AppError(400, "A key is letters, digits, - and _ (up to 64)");
  return join(appDir(filesDir, id), "data", `${key}.json`);
}

/** One data document of an app, or null when there is none. */
export async function readAppData(filesDir: string, id: string, key: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(docPath(filesDir, id, key), "utf8")) as unknown;
  } catch (err) {
    if (err instanceof AppError) throw err;
    return null;
  }
}

/** The keys an app keeps, by name. */
export async function listAppData(filesDir: string, id: string): Promise<string[]> {
  const dir = join(appDir(filesDir, id), "data");
  try {
    return (await readdir(dir)).filter((f) => f.endsWith(".json") && APP_KEY_RE.test(f.slice(0, -5))).map((f) => f.slice(0, -5)).sort();
  } catch {
    return [];
  }
}

/** Keep (or, with null, remove) one data document of an app. */
export async function writeAppData(filesDir: string, id: string, key: string, value: unknown): Promise<void> {
  const file = docPath(filesDir, id, key);
  if (value === null || value === undefined) {
    await rm(file, { force: true });
    return;
  }
  const text = `${JSON.stringify(value, null, 2)}\n`;
  if (Buffer.byteLength(text) > APP_DATA_MAX_BYTES) throw new AppError(413, "That is more than an app keeps in one place (1 MB). Split it.");
  const dir = join(appDir(filesDir, id), "data");
  await mkdir(dir, { recursive: true });
  if (!existsSync(file) && (await listAppData(filesDir, id)).length >= APP_DATA_MAX_KEYS) throw new AppError(413, `An app keeps at most ${APP_DATA_MAX_KEYS} documents`);
  await atomicWrite(file, text);
}

/** An app's icon.svg, for the rail (drawn as a one-colour mask, never as a page). */
export async function appIcon(filesDir: string, id: string): Promise<string> {
  const file = join(appDir(filesDir, id), "icon.svg");
  const st = await stat(file).catch(() => null);
  if (!st || st.size > 100_000) throw new AppError(404, "No icon");
  return readFile(file, "utf8");
}

/** Where an app lives, as people and agents see it: a path relative to the shared files folder. */
export const appFolder = (filesDir: string, id: string) => relative(filesDir, join(appsDir(filesDir), id)).replace(/\\/g, "/");
