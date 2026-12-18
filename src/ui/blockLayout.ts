import * as Blockly from 'blockly';
import { selectionSize } from '../multiselect';

const FALLBACK_STEP = 3;
const MAX_SPAN = 540;
const MAX_MOVES = 24;

type Box = { left: number; right: number; top: number; bottom: number };
type Offset = { dx: number; dy: number };

function bottomNotch(block: Blockly.BlockSvg): number {
  let tail: Blockly.BlockSvg = block;
  let next = tail.getNextBlock() as Blockly.BlockSvg | null;
  while (next) {
    tail = next;
    next = tail.getNextBlock() as Blockly.BlockSvg | null;
  }
  if (!tail.nextConnection) return 0;
  return block.workspace.getRenderer().getConstants().NOTCH_HEIGHT;
}

function boxOf(block: Blockly.BlockSvg): Box {
  const r = block.getBoundingRectangle();
  return { left: r.left, right: r.right, top: r.top, bottom: r.bottom - bottomNotch(block) };
}

function shifted(box: Box, by: Offset): Box {
  return {
    left: box.left + by.dx,
    right: box.right + by.dx,
    top: box.top + by.dy,
    bottom: box.bottom + by.dy,
  };
}

function overlaps(a: Box, b: Box): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

function stepOf(workspace: Blockly.WorkspaceSvg): number {
  const grid = workspace.getGrid();
  return grid && grid.shouldSnap() ? grid.getSpacing() : FALLBACK_STEP;
}

function ringCells(ring: number): { gx: number; gy: number }[] {
  const cells: { gx: number; gy: number }[] = [];
  for (let gx = -ring; gx <= ring; gx++) {
    cells.push({ gx, gy: -ring }, { gx, gy: ring });
  }
  for (let gy = -ring + 1; gy <= ring - 1; gy++) {
    cells.push({ gx: -ring, gy }, { gx: ring, gy });
  }
  return cells.sort((a, b) => a.gx * a.gx + a.gy * a.gy - (b.gx * b.gx + b.gy * b.gy));
}

function nearestFreeOffset(box: Box, others: Box[], step: number): Offset | null {
  const maxRing = Math.max(2, Math.ceil(MAX_SPAN / step));
  for (let ring = 1; ring <= maxRing; ring++) {
    for (const cell of ringCells(ring)) {
      const candidate = { dx: cell.gx * step, dy: cell.gy * step };
      if (!others.some(other => overlaps(shifted(box, candidate), other))) return candidate;
    }
  }
  return null;
}

function makeRoomFor(workspace: Blockly.WorkspaceSvg, pinnedId: string) {
  const queue: string[] = [pinnedId];
  const seen = new Set<string>();
  const step = stepOf(workspace);

  for (let moved = 0; queue.length && moved < MAX_MOVES;) {
    const sourceId = queue.shift()!;
    const blocks = workspace.getTopBlocks(false) as Blockly.BlockSvg[];
    const boxes = new Map(blocks.map(b => [b.id, boxOf(b)]));
    const source = boxes.get(sourceId);
    if (!source) continue;

    for (const victim of blocks) {
      if (victim.id === sourceId) continue;
      if (!overlaps(source, boxes.get(victim.id)!)) continue;

      const mover =
        victim.isMovable() && victim.id !== pinnedId
          ? victim
          : (workspace.getBlockById(sourceId) as Blockly.BlockSvg);
      if (!mover || !mover.isMovable() || seen.has(mover.id)) continue;
      seen.add(mover.id);

      const others = blocks.filter(b => b.id !== mover.id).map(b => boxes.get(b.id)!);
      const spot = nearestFreeOffset(boxes.get(mover.id)!, others, step);
      if (!spot) continue;
      mover.moveBy(spot.dx, spot.dy);
      moved++;
      queue.push(mover.id);
      if (mover.id === sourceId) break;
    }
  }
}

export function initBlockLayout(workspace: Blockly.WorkspaceSvg) {
  let adjusting = false;
  Blockly.BlockSvg.prototype.bumpNeighbours = function () {};

  workspace.addChangeListener((event: Blockly.Events.Abstract) => {
    if (adjusting || event.type !== Blockly.Events.BLOCK_MOVE) return;

    const move = event as Blockly.Events.BlockMove;
    if (!move.reason?.includes('drag') || !move.blockId) return;
    if (selectionSize() > 1) return;

    const moved = workspace.getBlockById(move.blockId) as Blockly.BlockSvg | null;
    if (!moved || moved.isInFlyout) return;
    const block = moved.getRootBlock() as Blockly.BlockSvg;
    if (!block || block.isInFlyout) return;

    adjusting = true;
    const previous = Blockly.Events.getGroup();
    Blockly.Events.setGroup(move.group || true);
    try {
      makeRoomFor(workspace, block.id);
    } finally {
      Blockly.Events.setGroup(previous || false);
      adjusting = false;
    }
  });
}
