import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Schema, type Node } from '@milkdown/kit/prose/model';
import { EditorState, TextSelection } from '@milkdown/kit/prose/state';
import { updateDoc } from '../webview/docDiff.ts';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'text*' },
    heading: { group: 'block', content: 'text*', attrs: { level: { default: 1 }, id: { default: '' } } },
    code: { group: 'block', content: 'text*', code: true },
    quote: { group: 'block', content: 'block+' },
    text: {},
  },
});
const text = (value: string) => (value ? [schema.text(value)] : []);
const p = (value: string) => schema.node('paragraph', null, text(value));
const h = (value: string, id = '') => schema.node('heading', { id }, text(value));
const code = (value: string) => schema.node('code', null, text(value));
const quote = (...blocks: Node[]) => schema.node('quote', null, blocks);
const doc = (...blocks: Node[]) => schema.node('doc', null, blocks);

/** Updates a document with the cursor before `|` in the given text, and returns the text around the cursor after it. */
function cursorAfterUpdate(from: Node, to: Node, marked: string): string {
  const [before, after] = marked.split('|');
  let cursor = -1;
  from.descendants((node, pos) => {
    if (node.isText && node.text === before + after) {
      cursor = pos + before.length;
    }
  });
  const state = EditorState.create({ doc: from, selection: TextSelection.create(from, cursor) });
  const next = state.apply(updateDoc(state.tr, to));
  assert.ok(next.doc.eq(to), next.doc.toString());
  const { $from } = next.selection;
  const content = $from.parent.textContent;
  return `${content.slice(0, $from.parentOffset)}|${content.slice($from.parentOffset)}`;
}

test('a cursor between changed blocks stays where it is', () => {
  const from = doc(p('(a)'), p('middle'), h('[ b'), p('c ]'), p('end'));
  const to = doc(code('a'), p('middle'), code('b = c'), p('end'));
  assert.equal(cursorAfterUpdate(from, to, 'mid|dle'), 'mid|dle');
  assert.equal(cursorAfterUpdate(from, to, 'e|nd'), 'e|nd');
});

test('a cursor in a changed block keeps its place around the change', () => {
  const from = doc(p('1'), p('before (x) after'), quote(p('(z)'), p('in (y) quote'), p('(z)')), p('2'));
  const to = doc(p('one'), p('before  after'), quote(code('z'), p('in  quote'), code('z')), p('two'));
  assert.equal(cursorAfterUpdate(from, to, 'be|fore (x) after'), 'be|fore  after');
  assert.equal(cursorAfterUpdate(from, to, 'before (x) af|ter'), 'before  af|ter');
  assert.equal(cursorAfterUpdate(from, to, 'in (y) quo|te'), 'in  quo|te');
});

test('a cursor next to a block that was replaced keeps its place', () => {
  const from = doc(p('[ a ]'), p('see (x) here'), h('[ b'), p('c ]'), h('on (y)', 'on-y'));
  const to = doc(code('a'), p('see  here'), code('b = c'), h('on ', 'on-y'));
  assert.equal(cursorAfterUpdate(from, to, 'se|e (x) here'), 'se|e  here');
  assert.equal(cursorAfterUpdate(from, to, 'o|n (y)'), 'o|n ');
});

test('headings that only lack their generated id are left alone', () => {
  const state = EditorState.create({ doc: doc(h('Title', 'title'), p('a')) });
  assert.equal(updateDoc(state.tr, doc(h('Title'), p('a'))).docChanged, false);
  assert.equal(updateDoc(state.tr, doc(h('Title'), p('b'))).doc.child(0).attrs.id, 'title');
});

test('random documents become the new document', () => {
  let seed = 3;
  const random = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return Math.floor((seed / 2 ** 31) * n);
  };
  const block = (depth = 0): Node => {
    const value = ['', 'a', 'ab', 'ba', 'aab'][random(5)];
    const kind = random(depth < 2 ? 4 : 3);
    return kind === 3
      ? quote(...Array.from({ length: 1 + random(3) }, () => block(depth + 1)))
      : [p, h, code][kind](value);
  };
  for (let i = 0; i < 5000; i++) {
    const from = doc(...Array.from({ length: 1 + random(8) }, () => block()));
    const kept = from.children.filter(() => random(4) > 0).map((node) => (random(4) === 0 ? block() : node));
    const to = doc(...kept, ...Array.from({ length: kept.length ? random(3) : 1 }, () => block()));
    const result = updateDoc(EditorState.create({ doc: from }).tr, to).doc;
    assert.ok(result.eq(to), `${from}\n→ ${to}\ngot ${result}`);
  }
});
