import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type RefObject,
} from 'react';

export interface MenuItem {
  label: string;
  /** Why the item is unavailable, or an empty string. */
  problem: string;
  onSelect: () => void;
  /** Set for an item that turns something on or off. */
  checked?: boolean;
  /** Shown beside the label. The key itself is handled elsewhere. */
  shortcut?: string;
  /** Puts a line above the item. */
  separated?: boolean;
}

interface Props {
  label: string;
  x: number;
  y: number;
  items: MenuItem[];
  onClose: () => void;
  /** The bar this menu hangs from. It handles clicks on itself. */
  bar?: RefObject<HTMLElement | null>;
  /** Moves to the menu on the left (-1) or right (1). */
  onSide?: (step: -1 | 1) => void;
}

export function ContextMenu({ label, x, y, items, onClose, bar, onSide }: Props) {
  const menu = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const hasChecks = items.some((item) => item.checked !== undefined);

  useLayoutEffect(() => {
    const element = menu.current!;
    element.style.left = `${Math.max(0, Math.min(x, window.innerWidth - element.offsetWidth - 4))}px`;
    element.style.top = `${Math.max(0, Math.min(y, window.innerHeight - element.offsetHeight - 4))}px`;
  }, [x, y]);

  useEffect(() => {
    const before = document.activeElement;
    menu.current?.querySelector('button')?.focus();
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!menu.current?.contains(target) && !bar?.current?.contains(target)) close.current();
    };
    const leave = () => close.current();
    // Capture, because the console keeps mouse events to itself.
    document.addEventListener('mousedown', outside, true);
    window.addEventListener('blur', leave);
    window.addEventListener('resize', leave);
    return () => {
      document.removeEventListener('mousedown', outside, true);
      window.removeEventListener('blur', leave);
      window.removeEventListener('resize', leave);
      if (before instanceof HTMLElement) before.focus();
    };
  }, [bar]);

  function onKeyDown(event: KeyboardEvent) {
    const buttons = [...menu.current!.querySelectorAll('button')];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const last = buttons.length - 1;
    const next = {
      ArrowDown: index === last ? 0 : index + 1,
      ArrowUp: index <= 0 ? last : index - 1,
      Home: 0,
      End: last,
    }[event.key];
    if (next !== undefined) buttons[next]?.focus();
    else if (event.key === 'Escape' || event.key === 'Tab') onClose();
    else if (onSide && event.key === 'ArrowLeft') onSide(-1);
    else if (onSide && event.key === 'ArrowRight') onSide(1);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  return (
    <div className="menu" role="menu" aria-label={label} ref={menu} onKeyDown={onKeyDown}>
      {items.map((item) => (
        <Fragment key={item.label}>
          {item.separated && <div role="separator" />}
          <button
            type="button"
            role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
            aria-checked={item.checked}
            aria-disabled={Boolean(item.problem)}
            title={item.problem}
            onClick={() => {
              if (item.problem) return;
              onClose();
              item.onSelect();
            }}
          >
            {hasChecks && (
              <svg className="tick" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
                {item.checked && (
                  <path d="M2 6.5l2.8 2.8L10 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
                )}
              </svg>
            )}
            <span>{item.label}</span>
            {item.shortcut && (
              <span className="shortcut" aria-hidden="true">
                {item.shortcut}
              </span>
            )}
          </button>
        </Fragment>
      ))}
    </div>
  );
}
