import { useLayoutEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { useMediaQuery, WIDE_QUERY } from "./useMediaQuery.ts";
import { CheckIcon } from "./icons.tsx";

export interface MenuItem {
  label: string;
  shortLabel?: string;
  icon: ReactNode;
  checked?: boolean;
  danger: boolean;
  run: () => void;
}

export interface MenuState {
  x: number;
  y: number;
  items: MenuItem[];
}

export function placeMenu(x: number, y: number, items: MenuItem[]): MenuState {
  return { x, y, items };
}

export function menuOnContext(onMenu: (x: number, y: number) => void) {
  return (event: MouseEvent) => {
    event.preventDefault();
    const { clientX, clientY } = event;
    if (!event.buttons) {
      onMenu(clientX, clientY);
      return;
    }
    const release = () => requestAnimationFrame(() => onMenu(clientX, clientY));
    document.addEventListener("pointerup", release, { once: true, capture: true });
  };
}

export function ContextMenu({ menu }: { menu: MenuState | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const wide = useMediaQuery(WIDE_QUERY);
  const items = menu?.items ?? [];
  const actions = items.filter((item) => !item.danger && item.checked === undefined);
  const tiles = wide && actions.length > 1 && actions.length <= 3;
  const rows = tiles ? items.filter((item) => item.checked !== undefined || item.danger) : items;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!menu || !el) return;
    el.showPopover();
    el.style.insetBlockStart = `${Math.max(8, Math.min(menu.y, innerHeight - el.offsetHeight - 8))}px`;
    el.style.insetInlineStart = `${Math.max(8, Math.min(menu.x, innerWidth - el.offsetWidth - 8))}px`;
    const close = () => el.hidePopover();
    window.addEventListener("resize", close, { once: true });
    return () => window.removeEventListener("resize", close);
  }, [menu]);

  const button = (item: MenuItem) => (
    <button
      key={item.label}
      aria-label={item.label}
      type="button"
      role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
      aria-checked={item.checked}
      className={item.danger ? "danger" : undefined}
      onClick={() => {
        ref.current?.hidePopover();
        item.run();
      }}
    >
      {item.icon}
      <span>{tiles ? item.shortLabel ?? item.label : item.label}</span>
      {item.checked !== undefined && (wide ? <span className="menu-switch" aria-hidden="true" /> : item.checked && <CheckIcon className="privacy-check" />)}
    </button>
  );

  return (
    <div className="menu context-menu" popover="auto" role="menu" ref={ref}>
      {tiles && <div className="menu-tiles">{actions.map(button)}</div>}
      {rows.map(button)}
    </div>
  );
}
