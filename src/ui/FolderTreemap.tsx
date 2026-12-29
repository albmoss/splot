import { useMemo, type DragEvent } from "react";
import { menuOnContext } from "./ContextMenu.tsx";
import { TrashIcon } from "./icons.tsx";

export interface TreemapFolder {
  id: string | null;
  name: string;
  count: number;
  current: boolean;
  editable: boolean;
  dropTarget?: boolean;
  onDragOver?: (event: DragEvent<HTMLElement>) => void;
  onDragLeave?: (event: DragEvent<HTMLElement>) => void;
  onDrop?: (event: DragEvent<HTMLElement>) => void;
  onClick: () => void;
  onRename?: () => void;
  onDelete?: () => void;
  onMenu?: (x: number, y: number) => void;
}

interface TreemapTile {
  folder: TreemapFolder;
  tone: number;
  left: number;
  top: number;
  width: number;
  height: number;
  areaPct: number;
}

function compactMap(folders: TreemapFolder[], folded: boolean) {
  const sorted = folders.map((folder, tone) => ({ folder, tone: tone % 6 }))
    .sort((a, b) => b.folder.count - a.folder.count);
  const max = Math.max(1, sorted[0]?.folder.count ?? 0);
  const tiles: TreemapTile[] = [];
  let height = 0;
  for (let i = 0; i < sorted.length;) {
    // Keep two full-width rows for two folders. Larger folded maps end in pairs
    // so the smallest folder never takes twice the width of its neighbours.
    const lead = i === 0 && (!folded || sorted.length === 2 || sorted.length % 2 === 1);
    const row = sorted.slice(i, i + (lead ? 1 : 2));
    const count = row[0].folder.count;
    const size = folded
      ? 50 + Math.round(28 * count / max)
      : lead ? 128 : row.length === 1 ? 64 : 90 + 28 * Math.sqrt(count / max);
    const other = row[1]?.folder.count ?? 0;
    const width = row.length === 1 ? 100 : 50 + 7 * (count - other) / (folded ? Math.max(1, count + other) : max);
    row.forEach(({ folder, tone }, index) => {
      tiles.push({ folder, tone, left: index ? width : 0, width: index ? 100 - width : width,
        top: height, height: size, areaPct: lead ? 30 : 15 });
    });
    height += size;
    i += row.length;
  }
  for (const tile of tiles) {
    tile.top *= 100 / height;
    tile.height *= 100 / height;
  }
  return { tiles, height };
}

function sidebarMap(folders: TreemapFolder[]) {
  const sorted = folders.map((folder, tone) => ({
    folder,
    tone: tone % 6,
    weight: Math.pow(folder.count, 0.85),
  })).sort((a, b) => b.weight - a.weight);
  const sum = sorted.reduce((total, node) => total + node.weight, 0);
  const minimum = 24;
  const extra = 208 - minimum;
  const height = extra + minimum * sorted.length;
  const nodes = sorted.map((node) => ({
    ...node,
    area: minimum + extra * (sum ? node.weight / sum : 1 / sorted.length),
  }));
  const tiles: TreemapTile[] = [];
  const column = (items: typeof nodes, left: number, width: number, top: number, scale: number) => {
    for (const { folder, tone, area } of items) {
      const size = area * scale;
      tiles.push({
        folder, tone, left, width,
        top: top * 100 / height,
        height: size * 100 / height,
        areaPct: width * size / height,
      });
      top += size;
    }
  };

  let top = 0;
  let start = 0;
  while (start < nodes.length) {
    const remaining = height - top;
    const first = nodes[start];
    if (nodes.length - start === 2 && nodes[start + 1].area < 44 && first.area >= 44) {
      const bottom = Math.min(44, remaining / 2);
      column([first], 0, 100, top, (remaining - bottom) / first.area);
      column([nodes[start + 1]], 0, 100, height - bottom, bottom / nodes[start + 1].area);
      break;
    }
    let split = start + 1;
    let left = first.area;
    while (split < nodes.length && Math.abs(remaining / 2 - left - nodes[split].area) < Math.abs(remaining / 2 - left)) {
      left += nodes[split++].area;
    }
    const ratio = left / remaining;
    const dominant = nodes.length - start > 2 && first.area > 1.7 * nodes[start + 1].area;
    if (split === nodes.length || dominant || (first.area >= 44 && (ratio < 0.43 || ratio > 0.57))) {
      column([first], 0, 100, top, 1);
      top += first.area;
      start++;
      continue;
    }
    const width = Math.max(43, Math.min(57, ratio * 100));
    column(nodes.slice(start, split), 0, width, top, remaining / left);
    column(nodes.slice(split), width, 100 - width, top, remaining / (remaining - left));
    break;
  }
  return { tiles, height };
}

export function FolderTreemap({ folders, editing, sidebar, folded }: { folders: TreemapFolder[]; editing?: boolean; sidebar: boolean; folded: boolean }) {
  const { tiles, height } = useMemo(() => {
    if (sidebar && !folded) return sidebarMap(folders);
    return compactMap(folders, folded);
  }, [folders, sidebar, folded]);

  return (
    <div className="folder-treemap" style={{ blockSize: `${height}px` }} role="list" aria-label="Foldery">
      {tiles.map((tile) => {
        const { folder } = tile;
        const pxH = (tile.height / 100) * height;
        const size = tile.areaPct > 22 ? "lg" : tile.areaPct < 10 ? "sm" : "md";
        const compact = !folded && pxH < (sidebar ? 61 : 70);
        return (
          <div
            key={folder.id ?? "__default__"}
            className="treemap-cell"
            role="listitem"
            style={{
              left: `${tile.left}%`,
              top: `${tile.top}%`,
              width: `${tile.width}%`,
              height: `${tile.height}%`,
            }}
          >
            <button
              type="button"
              className="treemap-tile"
              data-tone={tile.tone}
              data-size={size}
              data-compact={compact || undefined}
              data-editable={folder.editable || undefined}
              data-drop-target={folder.dropTarget || undefined}
              aria-current={folder.current ? "true" : undefined}
              title={`${folder.name} (${folder.count})`}
              onClick={folder.onClick}
              onContextMenu={folder.onMenu ? menuOnContext(folder.onMenu) : undefined}
              onDragOver={folder.onDragOver}
              onDragLeave={folder.onDragLeave}
              onDrop={folder.onDrop}
            >
              <span className="treemap-count">{folder.count}</span>
              <span className="treemap-name">{folder.name}</span>
            </button>
            {editing && folder.editable && folder.onDelete && (
              <button
                type="button"
                className="treemap-delete"
                aria-label={`Usuń ${folder.name}`}
                title="Usuń"
                onClick={(event) => {
                  event.stopPropagation();
                  folder.onDelete?.();
                }}
              >
                <TrashIcon />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
