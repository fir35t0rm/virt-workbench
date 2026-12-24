import { useEffect, useRef, type KeyboardEvent, type MouseEvent } from 'react';

export interface TabInfo {
  key: string;
  vmid: number;
  name: string;
  /** Shown on the tab when more than one server is connected. */
  server?: string;
  /** Status class of the dot, such as "running" or "busy". */
  dot: string;
  /** The server and status in words, for the tooltip. */
  details: string;
}

interface Props {
  tabs: TabInfo[];
  activeKey: string | null;
  /** `enter` is true when the user means to use the console, not just look past it. */
  onActivate: (key: string, enter: boolean) => void;
  onClose: (key: string) => void;
  onMenu: (key: string, event: MouseEvent<HTMLElement>) => void;
}

export function TabStrip({ tabs, activeKey, onActivate, onClose, onMenu }: Props) {
  const strip = useRef<HTMLDivElement>(null);

  useEffect(() => {
    strip.current
      ?.querySelector('[aria-selected="true"]')
      ?.parentElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeKey]);

  function onKeyDown(event: KeyboardEvent, index: number) {
    const last = tabs.length - 1;
    const next = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    }[event.key];
    if (next !== undefined) {
      onActivate(tabs[next]!.key, false);
      strip.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
    } else if (event.key === 'Delete') {
      onClose(tabs[index]!.key);
    } else {
      return;
    }
    event.preventDefault();
  }

  return (
    <div className="tabs" role="tablist" aria-label="Open guests" ref={strip}>
      {tabs.map((tab, index) => (
        <div
          key={tab.key}
          className="tab"
          role="presentation"
          onContextMenu={(event) => onMenu(tab.key, event)}
          // Middle click closes a tab, as in a browser.
          onAuxClick={(event) => {
            if (event.button === 1) onClose(tab.key);
          }}
        >
          <button
            type="button"
            role="tab"
            id={`tab-${tab.key}`}
            data-tab={tab.vmid}
            aria-selected={tab.key === activeKey}
            aria-controls={`panel-${tab.key}`}
            tabIndex={tab.key === activeKey ? 0 : -1}
            title={`${tab.vmid} ${tab.name} on ${tab.details}`}
            onClick={() => onActivate(tab.key, true)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            <span className={`dot ${tab.dot}`} aria-hidden="true" />
            <span className="name">{tab.name}</span>
            {tab.server && <span className="name server-label">{tab.server}</span>}
          </button>
          <button
            type="button"
            className="close"
            aria-label={`Close ${tab.name}`}
            title="Close tab. The guest keeps running."
            tabIndex={-1}
            onClick={() => onClose(tab.key)}
          >
            <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
              <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" stroke="currentColor" strokeWidth="1.5" />
            </svg>
          </button>
        </div>
      ))}
    </div>
  );
}
