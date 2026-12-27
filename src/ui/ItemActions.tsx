import { useState } from "react";
import { ContextMenu, placeMenu, type MenuState } from "./ContextMenu.tsx";
import { EditIcon, MoreIcon, TrashIcon } from "./icons.tsx";

interface ItemActionsProps {
  wide: boolean;
  className: string;
  label: string;
  card?: boolean;
  onEdit: () => void;
  onDelete: () => void;
}

export function ItemActions({ wide, className, label, card, onEdit, onDelete }: ItemActionsProps) {
  const [menu, setMenu] = useState<MenuState | null>(null);
  if (wide) {
    return (
      <>
        <button type="button" className={className} aria-label={card ? "Edytuj kartę" : "Edytuj"} title="Edytuj" onClick={onEdit}>
          <EditIcon />
        </button>
        <button type="button" className={className + " danger"} aria-label={card ? "Usuń kartę" : "Usuń"} title="Usuń" onClick={onDelete}>
          <TrashIcon />
        </button>
      </>
    );
  }
  return (
    <>
      <button
        type="button"
        className={className}
        aria-label={label}
        aria-haspopup="menu"
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          setMenu(placeMenu(rect.left, rect.bottom + 5, [
            { label: "Edytuj", icon: <EditIcon />, danger: false, run: onEdit },
            { label: "Usuń", icon: <TrashIcon />, danger: true, run: onDelete },
          ]));
        }}
      >
        <MoreIcon />
      </button>
      {menu && <ContextMenu menu={menu} />}
    </>
  );
}
