import { useRef, useState } from 'react';
import { ContextMenu, type MenuItem } from './ContextMenu.tsx';

interface Props {
  menus: { label: string; items: MenuItem[] }[];
}

export function MenuBar({ menus }: Props) {
  const bar = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<number | null>(null);
  const wrap = (index: number) => (index + menus.length) % menus.length;
  const button = (index: number) => bar.current?.querySelectorAll('button')[index];
  const current = open === null ? undefined : menus[open];
  const box = open === null ? undefined : button(open)?.getBoundingClientRect();

  return (
    <>
      <div className="menubar" role="menubar" aria-label="Main menu" ref={bar}>
        {menus.map((menu, index) => (
          <button
            key={menu.label}
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={open === index}
            // Leaves the keyboard with the console, which gets it back when the menu closes.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setOpen(open === index ? null : index)}
            onMouseEnter={() => {
              if (open !== null) setOpen(index);
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowRight') button(wrap(index + 1))?.focus();
              else if (event.key === 'ArrowLeft') button(wrap(index - 1))?.focus();
              else if (event.key === 'ArrowDown') setOpen(index);
              else return;
              event.preventDefault();
            }}
          >
            {menu.label}
          </button>
        ))}
      </div>
      {current && box && (
        <ContextMenu
          key={current.label}
          label={current.label}
          x={box.left}
          y={box.bottom}
          items={current.items}
          bar={bar}
          onClose={() => setOpen(null)}
          onSide={(step) => setOpen(wrap(open! + step))}
        />
      )}
    </>
  );
}
