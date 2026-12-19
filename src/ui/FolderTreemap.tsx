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

interface WeightedNode {
  folder: TreemapFolder;
  tone: number;
  order: number;
  weight: number;
  area: number;
}

function worstAspect(areas: number[], side: number): number {
  if (!areas.length || side <= 0) return Infinity;
  let sum = 0;
  let min = Infinity;
  let max = 0;
  for (const a of areas) {
    sum += a;
    if (a < min) min = a;
    if (a > max) max = a;
  }
  if (sum <= 0 || min <= 0) return Infinity;
  const s2 = side * side;
  const sum2 = sum * sum;
  return Math.max((s2 * max) / sum2, sum2 / (s2 * min));
}

function squarify(folders: TreemapFolder[], boxW: number, boxH: number): TreemapTile[] {
  if (!folders.length) return [];
  const totalArea = boxW * boxH;
  const raw = folders.map((folder, index) => ({
    folder,
    tone: index % 6,
    order: index,
    weight: Math.pow(Math.max(0, folder.count) + 4, 0.62),
    area: 0,
  }));
  const totalWeight = raw.reduce((acc, item) => acc + item.weight, 0) || 1;
  const nodes: WeightedNode[] = raw
    .map((item) => ({ ...item, area: (item.weight / totalWeight) * totalArea }))
    .sort((a, b) => b.area - a.area || a.order - b.order);

  const tiles: TreemapTile[] = [];
  let x = 0;
  let y = 0;
  let w = boxW;
  let h = boxH;
  let i = 0;

  while (i < nodes.length) {
    const side = Math.min(w, h);
    const row: WeightedNode[] = [nodes[i]!];
    const rowAreas: number[] = [nodes[i]!.area];
    let currentWorst = worstAspect(rowAreas, side);
    i++;

    while (i < nodes.length) {
      const candidate = nodes[i]!;
      const nextWorst = worstAspect([...rowAreas, candidate.area], side);
      if (nextWorst <= currentWorst) {
        row.push(candidate);
        rowAreas.push(candidate.area);
        currentWorst = nextWorst;
        i++;
      } else {
        break;
      }
    }

    const rowSum = rowAreas.reduce((acc, a) => acc + a, 0);
    if (w >= h) {
      const stripW = h > 0 ? Math.min(w, rowSum / h) : 0;
      let curY = y;
      for (let idx = 0; idx < row.length; idx++) {
        const node = row[idx]!;
        const isLast = idx === row.length - 1;
        const itemH = isLast ? Math.max(0, y + h - curY) : stripW > 0 ? node.area / stripW : 0;
        tiles.push({
          folder: node.folder,
          tone: node.tone,
          left: (x / boxW) * 100,
          top: (curY / boxH) * 100,
          width: (stripW / boxW) * 100,
          height: (itemH / boxH) * 100,
          areaPct: (node.area / totalArea) * 100,
        });
        curY += itemH;
      }
      x += stripW;
      w = Math.max(0, w - stripW);
    } else {
      const stripH = w > 0 ? Math.min(h, rowSum / w) : 0;
      let curX = x;
      for (let idx = 0; idx < row.length; idx++) {
        const node = row[idx]!;
        const isLast = idx === row.length - 1;
        const itemW = isLast ? Math.max(0, x + w - curX) : stripH > 0 ? node.area / stripH : 0;
        tiles.push({
          folder: node.folder,
          tone: node.tone,
          left: (curX / boxW) * 100,
          top: (y / boxH) * 100,
          width: (itemW / boxW) * 100,
          height: (stripH / boxH) * 100,
          areaPct: (node.area / totalArea) * 100,
        });
        curX += itemW;
      }
      y += stripH;
      h = Math.max(0, h - stripH);
    }
  }

  return tiles;
}

function sidebarMap(folders: TreemapFolder[]) {
  const sorted = folders.map((folder, tone) => ({
    folder,
    tone: tone % 6,
    weight: Math.pow(folder.count, 0.85),
  })).sort((a, b) => b.weight - a.weight);
  const sum = sorted.reduce((total, node) => total + node.weight, 0);
  const height = 184 + 24 * sorted.length;
  const nodes = sorted.map((node) => ({
    ...node,
    area: 24 + 184 * (sum ? node.weight / sum : 1 / sorted.length),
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

export function FolderTreemap({ folders, editing, sidebar }: { folders: TreemapFolder[]; editing?: boolean; sidebar: boolean }) {
  const { tiles, height } = useMemo(() => {
    if (sidebar) return sidebarMap(folders);
    const height = folders.length <= 3 ? 230 : folders.length <= 6 ? 284 : 332;
    return { tiles: squarify(folders, 240, height), height };
  }, [folders, sidebar]);

  return (
    <div className="folder-treemap" style={{ blockSize: `${height}px` }} role="list" aria-label="Foldery">
      {tiles.map((tile) => {
        const { folder } = tile;
        const pxH = (tile.height / 100) * height;
        const size = tile.areaPct > 22 ? "lg" : tile.areaPct < 10 ? "sm" : "md";
        const compact = pxH < (sidebar ? 61 : 56);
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
