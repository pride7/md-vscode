import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { splitFrontMatter } from './frontMatter.ts';
import type { TextChange } from './textDiff.ts';

export interface MathConversion {
  /** The replacements to make, in order and without overlaps. */
  changes: TextChange[];
  /** How many formulas the changes convert. */
  converted: number;
  /** How many formulas were recognized but left alone, because they would not survive the conversion. */
  skipped: number;
}

/** The parts of a markdown syntax tree node used here. */
interface Node {
  type: string;
  value?: string;
  children?: Node[];
  position?: { start: { offset?: number }; end: { offset?: number } };
}

/** An escaped bracket in running text: `\(`, `\)`, `\[` or `\]`. */
interface Delimiter {
  char: string;
  offset: number;
  parent: Node;
  /** The paragraph, heading or table cell it is in. */
  block: Node;
}

interface Dollar {
  offset: number;
  block: Node;
}

interface Formula {
  open: TextChange;
  close: TextChange;
  content: string;
  /** The kind of node the converted formula has to parse as. */
  type: 'math' | 'inlineMath';
  block: Node;
}

// The same syntax as the WYSIWYG editor, so both agree on what is code, a link or math.
const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath);

/**
 * Finds the changes that turn LaTeX's `\(…\)` and `\[…\]` into `$…$` and `$$…$$`.
 *
 * In markdown these delimiters are just escaped brackets, so they are only
 * taken for math in running text (not in code, HTML, links or existing math),
 * when they pair up, and when what is between them looks like a formula. The
 * result is parsed again, and formulas that don't come out as math are left as
 * they were.
 */
export function convertMathDelimiters(text: string): MathConversion {
  const { frontMatter, body } = splitFrontMatter(text);
  if (!/\\[([]/.test(body)) {
    return { changes: [], converted: 0, skipped: 0 };
  }
  const { delimiters, dollars } = scan(body);
  const found = findFormulas(body, delimiters);
  let formulas = found.formulas;
  for (;;) {
    const changes = changesFor(formulas, dollars);
    const misparsed = findMisparsed(body, formulas, changes);
    if (!misparsed) {
      return {
        changes: changes.map((c) => ({ ...c, start: c.start + frontMatter.length, end: c.end + frontMatter.length })),
        converted: formulas.length,
        skipped: found.skipped + found.formulas.length - formulas.length,
      };
    }
    // Only the first: it may be what breaks the ones after it.
    formulas = formulas.filter((formula) => formula !== misparsed);
  }
}

/** The text with its `\(…\)` and `\[…\]` math converted. */
export function withDollarMath(text: string): string {
  return applyChanges(text, convertMathDelimiters(text).changes);
}

/** Applies ordered, non-overlapping changes to a text. */
export function applyChanges(text: string, changes: TextChange[]): string {
  let result = '';
  let end = 0;
  for (const change of changes) {
    result += text.slice(end, change.start) + change.text;
    end = change.end;
  }
  return result + text.slice(end);
}

/** Collects the escaped brackets and the literal dollar signs in running text. */
function scan(text: string): { delimiters: Delimiter[]; dollars: Dollar[] } {
  const delimiters: Delimiter[] = [];
  const dollars: Dollar[] = [];
  const visit = (node: Node, parent: Node, block: Node, inLink: boolean) => {
    if (node.type === 'text') {
      const end = node.position?.end.offset ?? 0;
      for (let i = node.position?.start.offset ?? end; i < end; i++) {
        if (text[i] === '$') {
          dollars.push({ offset: i, block });
        } else if (text[i] === '\\' && /[!-/:-@[-`{-~]/.test(text[i + 1] ?? '')) {
          // `[\[1\]](url)` is a link labeled "[1]".
          if (/[()]/.test(text[i + 1]) || (/[[\]]/.test(text[i + 1]) && !inLink)) {
            delimiters.push({ char: text[i + 1], offset: i, parent, block });
          }
          // Skip the escaped character, so `\\(` is a backslash and a bracket.
          i++;
        }
      }
      return;
    }
    const isBlock = node.type === 'paragraph' || node.type === 'heading' || node.type === 'tableCell';
    const isLink = node.type === 'link' || node.type === 'linkReference';
    for (const child of node.children ?? []) {
      visit(child, node, isBlock ? node : block, inLink || isLink);
    }
  };
  const root = parser.parse(text) as Node;
  visit(root, root, root, false);
  return { delimiters, dollars };
}

function findFormulas(text: string, delimiters: Delimiter[]): { formulas: Formula[]; skipped: number } {
  const formulas: Formula[] = [];
  let skipped = 0;
  for (let i = 0; i < delimiters.length; i++) {
    const open = delimiters[i];
    const closeIndex = open.char === '(' ? matchParen(delimiters, i) : open.char === '[' ? matchBracket(delimiters, i) : -1;
    if (closeIndex < 0) {
      continue;
    }
    const close = delimiters[closeIndex];
    const content = text.slice(open.offset + 2, close.offset);
    if (open.char === '(') {
      if (!isInlineMath(content)) {
        continue;
      }
      // `$` has no escape inside `$…$`, and nested delimiters can't be told apart.
      if (closeIndex === i + 1 && !content.includes('$')) {
        formulas.push(inlineFormula(text, open, close, '$'));
      } else {
        skipped++;
      }
    } else {
      const layout = displayLayout(text, open, close);
      if (!isDisplayMath(content, layout)) {
        continue;
      }
      const formula = displayFormula(text, open, close, layout, formulas.at(-1));
      if (formula) {
        formulas.push(formula);
      } else {
        skipped++;
      }
    }
    i = closeIndex;
  }
  return { formulas, skipped };
}

/** Index of the `\)` that closes the `\(` at `index`, in the same block, or -1. */
function matchParen(delimiters: Delimiter[], index: number): number {
  let depth = 0;
  for (let i = index; i < delimiters.length && delimiters[i].block === delimiters[index].block; i++) {
    if (delimiters[i].char === '(') {
      depth++;
    } else if (delimiters[i].char === ')' && --depth === 0) {
      return i;
    }
  }
  return -1;
}

/**
 * Index of the `\]` that closes the `\[` at `index`, or -1. It may be in another
 * block: a line of a formula like `= b` or `+ c` is a heading underline or a list
 * item to the markdown parser.
 */
function matchBracket(delimiters: Delimiter[], index: number): number {
  for (let i = index + 1; i < delimiters.length; i++) {
    if (delimiters[i].char === ']') {
      return i;
    }
    if (delimiters[i].char === '[') {
      return -1;
    }
  }
  return -1;
}

const URL = /https?:\/\/|www\./i;
const COMMAND = /\\[a-zA-Z]/;
const TEXT_GROUP = /\\(?:text|mbox|mathrm|operatorname)[a-z]*\*?\s*\{[^{}]*\}/g;

function hasOperator(content: string): boolean {
  // Escaped characters are literal text.
  return /[\^_=<>+|]/.test(content.replace(/\\[^a-zA-Z]/g, ''));
}

/** Whether there are words in it, rather than variables or a function like `softmax(x)`. */
function hasProse(content: string): boolean {
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(content)) {
    return true;
  }
  return (content.match(/[A-Za-z]{4,}(?![A-Za-z(])/g) ?? []).some((word) => word !== word.toUpperCase());
}

function isInlineMath(content: string): boolean {
  if (!content.trim() || content.includes('`') || URL.test(content)) {
    return false;
  }
  return COMMAND.test(content) || hasOperator(content) || !hasProse(content);
}

interface DisplayLayout {
  /** Nothing but container markers (`>`, list bullets) comes before `\[` on its line. */
  startsLine: boolean;
  /** Nothing comes after `\]` on its line. */
  endsLine: boolean;
  /** `\[` and `\]` are both on a line of their own. */
  fenced: boolean;
  sameBlock: boolean;
}

function displayLayout(text: string, open: Delimiter, close: Delimiter): DisplayLayout {
  const startsLine =
    open.offset === open.block.position?.start.offset ||
    /^[\s>]*$/.test(text.slice(lineStart(text, open.offset), open.offset));
  const endsLine = !text.slice(close.offset + 2, lineEnd(text, close.offset)).trim();
  const fenced =
    startsLine &&
    endsLine &&
    !text.slice(open.offset + 2, lineEnd(text, open.offset)).trim() &&
    /^[\s>]*$/.test(text.slice(lineStart(text, close.offset), close.offset));
  return { startsLine, endsLine, fenced, sameBlock: open.block === close.block };
}

/**
 * Escaped square brackets are common in text (`\[1\]`, `\[x\]`, `\[TOC\]`), so
 * these take more evidence than `\(…\)`, the more so in the middle of a line.
 */
function isDisplayMath(content: string, layout: DisplayLayout): boolean {
  if (!content.trim() || content.includes('`') || URL.test(content)) {
    return false;
  }
  // Fences and headings: the brackets have nothing to do with each other.
  if (/^[\s>]*(?:~~~|\$\$|#{1,6}\s)/m.test(content)) {
    return false;
  }
  if (layout.fenced) {
    return true;
  }
  const standsAlone = layout.startsLine && layout.endsLine;
  if (!layout.sameBlock && (!standsAlone || /\n[\s>]*\n/.test(content))) {
    return false;
  }
  const bare = content.replace(TEXT_GROUP, '');
  // Text in brackets with formulas in it, rather than a formula with text in it.
  if (/\$|\\[()]/.test(bare.replace(/\\[\\$]/g, ''))) {
    return false;
  }
  if (COMMAND.test(content)) {
    return true;
  }
  const padded = /^\s[\s\S]*\s$/.test(content);
  if (standsAlone) {
    return hasOperator(content) || (padded && !hasProse(content));
  }
  return padded && hasOperator(content) && !hasProse(content);
}

/** Replaces the delimiters in place, dropping the spaces inside them: `\( x \)` → `$x$`. */
function inlineFormula(text: string, open: Delimiter, close: Delimiter, fence: string): Formula {
  const content = text.slice(open.offset + 2, close.offset);
  const leading = /^[ \t]*/.exec(content)![0].length;
  // A trailing `\ ` is a LaTeX space: keep it.
  const trailing = /(?:(?<!\\)[ \t]+)?$/.exec(content)![0].length;
  return {
    open: { start: open.offset, end: open.offset + 2 + leading, text: fence },
    close: { start: close.offset - trailing, end: close.offset + 2, text: fence },
    content,
    type: 'inlineMath',
    block: open.block,
  };
}

/** Text that would become a list, a heading, a quote... at the start of a line. */
const BLOCK_START = /^(?:[-+*](?:\s|$)|[-=]+\s*$|#{1,6}(?:\s|$)|\d{1,9}[.)](?:\s|$)|```|~~~|[>|<])/;

/** The checkbox of a task list item, at the end of what precedes its text. */
const CHECKBOX = /\[[ \txX]\][ \t]+$/;

/**
 * Markdown wants `$$` on lines of its own for a display formula, so this breaks
 * the line around the delimiters where needed. Where a line can't be broken (in
 * a heading, a table, bold text, after a checkbox), it falls back to `$$…$$`
 * within the line.
 */
function displayFormula(
  text: string,
  open: Delimiter,
  close: Delimiter,
  layout: DisplayLayout,
  previous: Formula | undefined,
): Formula | undefined {
  const content = text.slice(open.offset + 2, close.offset);
  const after = text.slice(close.offset + 2, lineEnd(text, close.offset));
  const inParagraph = open.parent.type === 'paragraph' && close.parent.type === 'paragraph';
  const afterCheckbox =
    open.offset === open.block.position?.start.offset &&
    CHECKBOX.test(text.slice(lineStart(text, open.offset), open.offset));
  const breakable =
    !afterCheckbox &&
    ((layout.startsLine && layout.endsLine) || (layout.sameBlock && inParagraph && !BLOCK_START.test(after.trim())));
  if (!breakable) {
    return layout.sameBlock && !content.includes('$') ? inlineFormula(text, open, close, '$$') : undefined;
  }
  if (content.includes('$$')) {
    return undefined;
  }

  const newLine = (text.includes('\r\n') ? '\r\n' : '\n') + containerPrefix(text, open);
  const openChange: TextChange = { start: open.offset, end: open.offset + 2, text: '$$' };
  const closeChange: TextChange = { start: close.offset, end: close.offset + 2, text: '$$' };
  // The formula before it on the line may have ended the line already.
  if (!layout.startsLine && previous?.close.end !== open.offset) {
    openChange.start -= /[ \t]*$/.exec(text.slice(0, open.offset))![0].length;
    openChange.text = newLine + openChange.text;
  }
  if (text.slice(open.offset + 2, lineEnd(text, open.offset)).trim()) {
    openChange.end += /^[ \t]*/.exec(content)![0].length;
    openChange.text += newLine;
  }
  if (!/^[\s>]*$/.test(text.slice(lineStart(text, close.offset), close.offset))) {
    closeChange.start -= /(?:(?<!\\)[ \t]+)?$/.exec(content)![0].length;
    closeChange.text = newLine + closeChange.text;
  }
  if (!layout.endsLine) {
    closeChange.end += /^[ \t]*/.exec(after)![0].length;
    closeChange.text += newLine;
  }
  return { open: openChange, close: closeChange, content, type: 'math', block: open.block };
}

/** What a new line needs in front to stay in the same quote or list item as the delimiter. */
function containerPrefix(text: string, { offset, block }: Delimiter): string {
  const start = lineStart(text, offset);
  const blockStart = block.position?.start.offset ?? start;
  if (blockStart > start) {
    // The block starts on this line, after its bullet (and checkbox): indent by as much.
    return text.slice(start, blockStart).replace(CHECKBOX, '').replace(/[^\s>]/g, ' ');
  }
  return /^[ \t>]*/.exec(text.slice(start, offset))![0];
}

/** The changes for all formulas, including escapes for `$` that would otherwise pair up with a new one. */
function changesFor(formulas: Formula[], dollars: Dollar[]): TextChange[] {
  const inlineBlocks = new Set(formulas.filter((f) => f.type === 'inlineMath').map((f) => f.block));
  const escapes = dollars
    .filter(({ offset, block }) => {
      const inFormula = formulas.some((f) => offset >= f.open.start && offset < f.close.end);
      return inlineBlocks.has(block) && !inFormula;
    })
    .map(({ offset }) => ({ start: offset, end: offset, text: '\\' }));
  return [...formulas.flatMap((f) => [f.open, f.close]), ...escapes].sort((a, b) => a.start - b.start);
}

/** The first formula that doesn't parse as math with the same content once the changes are made. */
function findMisparsed(text: string, formulas: Formula[], changes: TextChange[]): Formula | undefined {
  if (formulas.length === 0) {
    return undefined;
  }
  const math = new Map<number, Node>();
  const visit = (node: Node) => {
    if (node.type === 'math' || node.type === 'inlineMath') {
      math.set(node.position!.start.offset!, node);
    }
    node.children?.forEach(visit);
  };
  visit(parser.parse(applyChanges(text, changes)) as Node);

  const newOffsets = new Map<TextChange, number>();
  let shift = 0;
  for (const change of changes) {
    newOffsets.set(change, change.start + shift + change.text.indexOf('$'));
    shift += change.text.length - (change.end - change.start);
  }
  // Line prefixes (indentation and `>`) are not part of the parsed value.
  const normalize = (value: string) => value.replace(/[\s>]/g, '');
  return formulas.find((formula) => {
    const node = math.get(newOffsets.get(formula.open)!);
    return node?.type !== formula.type || normalize(node.value ?? '') !== normalize(formula.content);
  });
}

function lineStart(text: string, offset: number): number {
  return offset === 0 ? 0 : text.lastIndexOf('\n', offset - 1) + 1;
}

function lineEnd(text: string, offset: number): number {
  const end = text.indexOf('\n', offset);
  return end < 0 ? text.length : end;
}
