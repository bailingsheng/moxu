import type { VersionItem } from './types';

export type GraphLayoutMode = 'ai-lanes' | 'branch-tree';

export interface GraphNodeLayout {
  version: VersionItem;
  col: number;
  row: number;
  laneIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
  isBranch: boolean;
}

export interface GraphEdgeLayout {
  id: string;
  fromId: string;
  toId: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  isBranchEdge: boolean;
}

export interface GraphLane {
  index: number;
  label: string;
  y: number;
  height: number;
}

export interface GraphLayoutResult {
  nodes: GraphNodeLayout[];
  edges: GraphEdgeLayout[];
  lanes: GraphLane[];
  width: number;
  height: number;
}

export const NODE_WIDTH = 216;
export const NODE_HEIGHT = 130;
const COL_GAP = 56;
const ROW_GAP = 32;
const PAD_TOP = 28;
const PAD_RIGHT = 48;
const PAD_BOTTOM = 48;
const PAD_LEFT_LANES = 112;
const PAD_LEFT_TREE = 36;

export function computeVersionGraphLayout(
  versions: VersionItem[],
  mode: GraphLayoutMode
): GraphLayoutResult {
  if (versions.length === 0) {
    return { nodes: [], edges: [], lanes: [], width: 400, height: 240 };
  }

  const ordered = [...versions].sort(
    (a, b) => a.version_number - b.version_number || a.created_at.localeCompare(b.created_at)
  );
  const byId = new Map(ordered.map((v) => [v.id, v]));

  // Compute evolution column depth for each version
  const colMap = new Map<string, number>();
  const computeCol = (v: VersionItem, seen = new Set<string>()): number => {
    if (colMap.has(v.id)) return colMap.get(v.id)!;
    if (!v.parent_version_id || !byId.has(v.parent_version_id) || seen.has(v.id)) {
      colMap.set(v.id, 0);
      return 0;
    }
    seen.add(v.id);
    const parentCol = computeCol(byId.get(v.parent_version_id)!, seen);
    const col = parentCol + 1;
    colMap.set(v.id, col);
    return col;
  };
  for (const v of ordered) computeCol(v);

  const nodes: GraphNodeLayout[] = [];
  const lanes: GraphLane[] = [];
  const padLeft = mode === 'ai-lanes' ? PAD_LEFT_LANES : PAD_LEFT_TREE;

  if (mode === 'ai-lanes') {
    // Group vertical swimlanes by AI model in order of first appearance
    const modelOrder: string[] = [];
    for (const v of ordered) {
      const m = (v.ai_model || '未指定').trim() || '未指定';
      if (!modelOrder.includes(m)) modelOrder.push(m);
    }

    // Track sub-rows inside each lane if same AI produces multiple nodes at the same column
    const laneSlotCounts = new Map<string, number>(); // `${laneIdx}:${col}` -> count
    const laneMaxSubRows = new Map<number, number>();
    const nodeAssignments: { v: VersionItem; laneIdx: number; col: number; subRow: number }[] = [];

    for (const v of ordered) {
      const m = (v.ai_model || '未指定').trim() || '未指定';
      const laneIdx = modelOrder.indexOf(m);
      const col = colMap.get(v.id) ?? 0;
      const slotKey = `${laneIdx}:${col}`;
      const subRow = laneSlotCounts.get(slotKey) || 0;
      laneSlotCounts.set(slotKey, subRow + 1);
      laneMaxSubRows.set(laneIdx, Math.max(laneMaxSubRows.get(laneIdx) || 1, subRow + 1));
      nodeAssignments.push({ v, laneIdx, col, subRow });
    }

    // Compute Y offsets for each lane
    const laneTopY = new Map<number, number>();
    let cursorY = PAD_TOP;
    modelOrder.forEach((modelName, idx) => {
      const subRows = laneMaxSubRows.get(idx) || 1;
      const laneHeight = subRows * NODE_HEIGHT + (subRows - 1) * 18 + 24;
      laneTopY.set(idx, cursorY);
      lanes.push({
        index: idx,
        label: modelName,
        y: cursorY,
        height: laneHeight,
      });
      cursorY += laneHeight + 16;
    });

    for (const item of nodeAssignments) {
      const x = padLeft + item.col * (NODE_WIDTH + COL_GAP);
      const y = (laneTopY.get(item.laneIdx) ?? PAD_TOP) + 12 + item.subRow * (NODE_HEIGHT + 18);
      nodes.push({
        version: item.v,
        col: item.col,
        row: item.laneIdx,
        laneIndex: item.laneIdx,
        x,
        y,
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        isBranch: item.v.version_label.includes('.'),
      });
    }
  } else {
    // Compact branch-tree mode: main trunk stays on row 0, side branches flow cleanly downward
    const childrenMap = new Map<string | null, VersionItem[]>();
    for (const v of ordered) {
      const p = v.parent_version_id && byId.has(v.parent_version_id) ? v.parent_version_id : null;
      if (!childrenMap.has(p)) childrenMap.set(p, []);
      childrenMap.get(p)!.push(v);
    }

    const occupied = new Set<string>(); // `${col}:${row}`
    const rowMap = new Map<string, number>();

    const placeSubtree = (v: VersionItem, preferredRow: number) => {
      const col = colMap.get(v.id) ?? 0;
      let row = preferredRow;
      while (occupied.has(`${col}:${row}`)) {
        row += 1;
      }
      occupied.add(`${col}:${row}`);
      rowMap.set(v.id, row);

      const children = childrenMap.get(v.id) || [];
      if (children.length === 0) return;

      // Primary non-dotted continuation keeps the same row; side branches step downward
      const primaryIdx =
        children.length > 1 ? Math.max(0, children.findIndex((c) => !c.version_label.includes('.'))) : 0;

      const primary = children[primaryIdx];
      placeSubtree(primary, row);

      let branchOffset = 1;
      children.forEach((child, idx) => {
        if (idx === primaryIdx) return;
        placeSubtree(child, row + branchOffset);
        branchOffset += 1;
      });
    };

    const roots = childrenMap.get(null) || [];
    roots.forEach((root, idx) => placeSubtree(root, idx));

    // Fallback for any disconnected/cyclic nodes
    for (const v of ordered) {
      if (!rowMap.has(v.id)) {
        placeSubtree(v, 0);
      }
    }

    for (const v of ordered) {
      const col = colMap.get(v.id) ?? 0;
      const row = rowMap.get(v.id) ?? 0;
      nodes.push({
        version: v,
        col,
        row,
        laneIndex: row,
        x: padLeft + col * (NODE_WIDTH + COL_GAP),
        y: PAD_TOP + row * (NODE_HEIGHT + ROW_GAP),
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        isBranch: v.version_label.includes('.') || row > 0,
      });
    }
  }

  const nodeById = new Map(nodes.map((n) => [n.version.id, n]));
  const edges: GraphEdgeLayout[] = [];
  for (const node of nodes) {
    const pId = node.version.parent_version_id;
    if (pId && nodeById.has(pId)) {
      const parent = nodeById.get(pId)!;
      edges.push({
        id: `${parent.version.id}->${node.version.id}`,
        fromId: parent.version.id,
        toId: node.version.id,
        x1: parent.x + parent.width,
        y1: parent.y + parent.height / 2,
        x2: node.x,
        y2: node.y + node.height / 2,
        isBranchEdge: node.isBranch || parent.y !== node.y,
      });
    }
  }

  const maxRight = nodes.reduce((m, n) => Math.max(m, n.x + n.width), 360);
  const maxBottom = Math.max(
    nodes.reduce((m, n) => Math.max(m, n.y + n.height), 220),
    lanes.reduce((m, l) => Math.max(m, l.y + l.height), 220)
  );

  return {
    nodes,
    edges,
    lanes,
    width: maxRight + PAD_RIGHT,
    height: maxBottom + PAD_BOTTOM,
  };
}
