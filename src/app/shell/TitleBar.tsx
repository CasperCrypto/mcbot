import { Check, ChevronDown, Download, FolderOpen, Plus, Search, Upload } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { exportBoardFile, importBoardFile, openHermesSetup } from "../actions";
import { DEMO, REMOTE } from "../lib/engine";
import { useApp } from "../state/store";
import { Logo } from "../faces/FoodFace";
import { Kbd } from "../ui";
import { useDismiss } from "../lib/presence";
import { WindowControls } from "./WindowControls";

/** The McBot logo: the gray glass burger. */
export function BrandMark({ size = 22 }: { size?: number }) {
  return <Logo size={size} />;
}

function BoardMenu() {
  const boards = useApp((s) => s.boards);
  const boardId = useApp((s) => s.boardId);
  const setBoard = useApp((s) => s.setBoard);
  const setPalette = useApp((s) => s.setPalette);
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const current = boards.find((b) => b.id === boardId);
  const r = btn.current?.getBoundingClientRect();
  // Esc closes it; a click elsewhere lands on its scrim.
  const menu = useRef<HTMLDivElement>(null);
  const hide = useCallback(() => setOpen(false), []);
  useDismiss(open, hide, menu, { outside: false });
  return (
    <>
      <button ref={btn} className="board-btn" onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} data-testid="board-menu">
        {current?.name || "Board"} <ChevronDown size={14} />
      </button>
      {open && (
        <>
          <div className="scrim" onClick={() => setOpen(false)} />
          <div ref={menu} className="menu" role="menu" style={{ top: (r?.bottom ?? 40) + 6, left: r?.left ?? 0 }}>
            {boards.map((b) => (
              <button key={b.id} role="menuitem" onClick={() => { setBoard(b.id); setOpen(false); }}>
                <span className="grow ellipsis">{b.name || b.id}</span>
                {b.id === boardId && <Check size={14} />}
              </button>
            ))}
            <hr />
            <button role="menuitem" onClick={() => { setOpen(false); setPalette(true); }}><Plus size={14} /> New board…</button>
            <button role="menuitem" onClick={() => { setOpen(false); importBoardFile(); }}><Upload size={14} /> Import board…</button>
            {!REMOTE && <button role="menuitem" onClick={() => { setOpen(false); void openHermesSetup(); }} data-tip="Draw the agents in ~/.hermes as a board"><FolderOpen size={14} /> Open my Hermes setup</button>}
            {boardId && <button role="menuitem" onClick={() => { setOpen(false); void exportBoardFile(boardId); }}><Download size={14} /> Export this board</button>}
          </div>
        </>
      )}
    </>
  );
}

/**
 * The title bar holds the workspace and Search, nothing else (owner's decision, v8): the window's own
 * controls, the board's name (its menu: switch, new, import, export), Demo or the host you joined,
 * then Search ⌘K. What McBot is doing lives in the rail's Activity menu (Island.tsx), the team in the
 * rail's Team button, Compile on the Board.
 */
export function TitleBar() {
  const setPalette = useApp((s) => s.setPalette);
  return (
    <header className="titlebar" data-tauri-drag-region>
      <BrandMark size={18} />
      <BoardMenu />
      {DEMO && <span className="chip titlebar-chip" data-tip="Browser demo: compile is real, runs are simulated" data-tip-side="bottom" data-testid="demo-chip">Demo</span>}
      {REMOTE && <span className="chip titlebar-chip" data-tip={`You joined ${REMOTE.label}'s McBot: agents run on that computer`} data-tip-side="bottom" data-testid="remote-chip">{REMOTE.label}</span>}
      <div className="spacer" data-tauri-drag-region />
      <button className="search-pill" onClick={() => setPalette(true)} data-testid="open-palette">
        <Search size={14} /> <span className="search-label">Search</span> <Kbd>⌘K</Kbd>
      </button>
      <WindowControls />
    </header>
  );
}
