import { useLayoutEffect, useRef, type MouseEvent, type ReactNode } from "react";

export interface MenuItem {
  label: string;
  shortLabel?: string;
  icon: ReactNode;
  checked?: boolean;
  danger: boolean;
  run: () => void;
}

export interface MenuState {
  key?: number;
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

export function ContextMenu({ menu, onClose }: { menu: MenuState | null; onClose?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const items = menu?.items ?? [];
  const actions = items.filter((item) => !item.danger && item.checked === undefined);
  const tiles = actions.length > 1 && actions.length <= 3;
  const rows = tiles ? items.filter((item) => item.checked !== undefined || item.danger) : items;
  const menuKey = menu?.key ?? menu;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!menu) {
      if (el.matches(":popover-open")) el.hidePopover();
      return;
    }
    if (!el.matches(":popover-open")) el.showPopover();
    el.style.insetBlockStart = `${Math.max(8, Math.min(menu.y, innerHeight - el.offsetHeight - 8))}px`;
    el.style.insetInlineStart = `${Math.max(8, Math.min(menu.x, innerWidth - el.offsetWidth - 8))}px`;
    const close = () => el.hidePopover();
    window.addEventListener("resize", close, { once: true });
    return () => window.removeEventListener("resize", close);
  }, [menuKey]);

  const button = (item: MenuItem) => (
    <button
      key={item.label}
      aria-label={item.label}
      type="button"
      role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
      aria-checked={item.checked}
      className={item.danger ? "danger" : undefined}
      onClick={() => {
        if (item.checked === undefined) ref.current?.hidePopover();
        item.run();
      }}
    >
      {item.icon}
      <span>{tiles ? item.shortLabel ?? item.label : item.label}</span>
      {item.checked !== undefined && <span className="menu-switch" aria-hidden="true" />}
    </button>
  );

  return (
    <div
      className="menu context-menu"
      popover="auto"
      role="menu"
      ref={ref}
      onToggle={(event) => {
        if (event.newState === "closed") onClose?.();
      }}
    >
      {tiles && <div className="menu-tiles">{actions.map(button)}</div>}
      {rows.map(button)}
    </div>
  );
}
