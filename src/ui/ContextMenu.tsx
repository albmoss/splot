import { useLayoutEffect, useRef, type MouseEvent, type ReactNode } from "react";

export interface MenuItem {
  label: string;
  icon: ReactNode;
  danger: boolean;
  run: () => void;
}

export interface MenuState {
  x: number;
  y: number;
  items: MenuItem[];
}

export function placeMenu(x: number, y: number, items: MenuItem[]): MenuState {
  return { x: Math.min(x, innerWidth - 236), y: Math.min(y, innerHeight - 160), items };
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

  useLayoutEffect(() => {
    if (menu) ref.current?.showPopover();
  }, [menu]);

  return (
    <div
      className="menu context-menu"
      popover="auto"
      role="menu"
      ref={ref}
      style={menu ? { insetBlockStart: menu.y, insetInlineStart: menu.x } : undefined}
    >
      {menu?.items.map((item) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          className={item.danger ? "danger" : undefined}
          onClick={() => {
            ref.current?.hidePopover();
            item.run();
          }}
        >
          {item.icon}
          <span>{item.label}</span>
        </button>
      ))}
    </div>
  );
}
