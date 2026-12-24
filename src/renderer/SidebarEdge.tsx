import { useEffect, useState, type KeyboardEvent, type PointerEvent } from 'react';

const NORMAL = 280;
const MIN = 180;
const MAX = 600;
const STEP = 16;
const STORED = 'sidebarWidth';

/** Leaves at least half of the window for the console. */
function clamp(width: number): number {
  return Math.round(Math.max(MIN, Math.min(width, MAX, window.innerWidth / 2)));
}

/** The width of the sidebar, kept between runs. */
export function useSidebarWidth() {
  const [width, setWidth] = useState(() => clamp(Number(localStorage.getItem(STORED)) || NORMAL));
  useEffect(() => localStorage.setItem(STORED, String(width)), [width]);
  return [width, setWidth] as const;
}

interface Props {
  width: number;
  onChange: (width: number) => void;
}

/** The edge between the sidebar and the console. Drag it, use the arrow keys, or double-click to reset. */
export function SidebarEdge({ width, onChange }: Props) {
  function drag(event: PointerEvent<HTMLDivElement>) {
    // The edge keeps the pointer while it is held, so a console underneath never sees the drag.
    if (event.currentTarget.hasPointerCapture(event.pointerId)) onChange(clamp(event.clientX));
  }

  function press(event: KeyboardEvent) {
    const next = { ArrowLeft: width - STEP, ArrowRight: width + STEP, Home: MIN, End: MAX }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    onChange(clamp(next));
  }

  return (
    <div
      className="sidebar-edge"
      role="separator"
      aria-orientation="vertical"
      aria-label="Sidebar width"
      aria-valuenow={width}
      aria-valuemin={MIN}
      aria-valuemax={MAX}
      title="Drag to resize. Double-click to reset."
      tabIndex={0}
      // Leaves the keyboard with the console.
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={drag}
      onDoubleClick={() => onChange(clamp(NORMAL))}
      onKeyDown={press}
    />
  );
}
