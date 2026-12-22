import type { Node as ProseNode } from '@milkdown/kit/prose/model';
import type { Transform } from '@milkdown/kit/prose/transform';

/** How many blocks to look ahead for where two versions line up again. */
const MAX_LOOKAHEAD = 64;

/**
 * Turns the document of a transform into `next`, replacing only what differs.
 * Blocks that stay the same are left alone, and so is a cursor in them.
 */
export function updateDoc<T extends Transform>(tr: T, next: ProseNode): T {
  updateContent(tr, 0, tr.doc, next);
  if (!isSame(tr.doc, next)) {
    tr.replaceWith(0, tr.doc.content.size, next.content);
  }
  return tr;
}

/** Updates the content, starting at `pos`, of a node to that of its new version. */
function updateContent(tr: Transform, pos: number, oldNode: ProseNode, newNode: ProseNode): void {
  if (oldNode.isTextblock) {
    updateText(tr, pos, oldNode, newNode);
    return;
  }
  // From the last to the first, so that the positions of the others stay valid.
  for (const { offset, oldBlocks, newBlocks, aligned } of diffBlocks(oldNode, newNode).reverse()) {
    const start = pos + offset;
    if (aligned) {
      updateContent(tr, start + 1, oldBlocks[0], newBlocks[0]);
    } else {
      tr.replaceWith(start, start + totalSize(oldBlocks), newBlocks);
    }
  }
}

function updateText(tr: Transform, pos: number, oldNode: ProseNode, newNode: ProseNode): void {
  const start = oldNode.content.findDiffStart(newNode.content);
  if (start === null) {
    return;
  }
  let { a: endA, b: endB } = oldNode.content.findDiffEnd(newNode.content)!;
  const overlap = start - Math.min(endA, endB);
  if (overlap > 0) {
    endA += overlap;
    endB += overlap;
  }
  tr.replace(pos + start, pos + endA, newNode.slice(start, endB));
}

interface BlockChange {
  /** Where the old blocks start in their parent. */
  offset: number;
  oldBlocks: ProseNode[];
  newBlocks: ProseNode[];
  /** There is one of each, and they are versions of the same block. */
  aligned: boolean;
}

function diffBlocks(oldParent: ProseNode, newParent: ProseNode): BlockChange[] {
  const a = oldParent.children;
  const b = newParent.children;
  const changes: BlockChange[] = [];
  let i = 0;
  let j = 0;
  let offset = 0;
  while (i < a.length || j < b.length) {
    const aligned = i < a.length && j < b.length && isSimilar(a[i], b[j]);
    const [countA, countB] = aligned
      ? [1, 1]
      : (nextAligned(a.slice(i, i + MAX_LOOKAHEAD), b.slice(j, j + MAX_LOOKAHEAD)) ?? [a.length - i, b.length - j]);
    const oldBlocks = a.slice(i, i + countA);
    const newBlocks = b.slice(j, j + countB);
    if (!aligned || !isSame(oldBlocks[0], newBlocks[0])) {
      changes.push({ offset, oldBlocks, newBlocks, aligned });
    }
    offset += totalSize(oldBlocks);
    i += countA;
    j += countB;
  }
  return changes;
}

/** The fewest blocks to skip on either side to get to two that line up. */
function nextAligned(a: ProseNode[], b: ProseNode[]): [number, number] | undefined {
  for (let total = 1; total <= a.length + b.length - 2; total++) {
    for (let skipA = Math.max(0, total - b.length + 1); skipA <= Math.min(total, a.length - 1); skipA++) {
      if (isSimilar(a[skipA], b[total - skipA])) {
        return [skipA, total - skipA];
      }
    }
  }
  return undefined;
}

/** Whether two blocks are likely versions of the same block: one's text is the other's with some left out. */
function isSimilar(a: ProseNode, b: ProseNode): boolean {
  if (!hasSameMarkup(a, b)) {
    return false;
  }
  const [short, long] = [a.textContent, b.textContent].sort((x, y) => x.length - y.length);
  if (!short) {
    return isSame(a, b);
  }
  let matched = 0;
  for (let i = 0; i < long.length && matched < short.length; i++) {
    if (long[i] === short[matched]) {
      matched++;
    }
  }
  return matched === short.length;
}

function isSame(a: ProseNode, b: ProseNode): boolean {
  if (!hasSameMarkup(a, b)) {
    return false;
  }
  if (a.isTextblock || a.isLeaf) {
    return a.content.eq(b.content);
  }
  return a.childCount === b.childCount && a.children.every((child, i) => isSame(child, b.child(i)));
}

function hasSameMarkup(a: ProseNode, b: ProseNode): boolean {
  // The editor gives headings an id after parsing, so a freshly parsed one has none.
  return a.sameMarkup(b) || (a.type === b.type && a.type.name === 'heading' && a.attrs.level === b.attrs.level);
}

function totalSize(blocks: ProseNode[]): number {
  return blocks.reduce((sum, block) => sum + block.nodeSize, 0);
}
