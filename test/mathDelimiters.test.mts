import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyChanges, convertMathDelimiters } from '../src/mathDelimiters.ts';

const r = String.raw;

function convert(text: string): string {
  return applyChanges(text, convertMathDelimiters(text).changes);
}

function converts(cases: [from: string, to: string][]): void {
  for (const [from, to] of cases) {
    assert.equal(convert(from), to);
    assert.equal(convert(to), to, 'a second run changes nothing');
  }
}

function keeps(cases: string[]): void {
  for (const text of cases) {
    assert.deepEqual(convertMathDelimiters(text).changes, [], text);
  }
}

test('converts inline formulas and drops the padding', () => {
  converts([
    [r`质能方程 \(E = mc^2\)，其中 \( m \) 是质量。`, r`质能方程 $E = mc^2$，其中 $m$ 是质量。`],
    [r`\(x\), \(5\), \(ABCD\), \(softmax(x)\)`, r`$x$, $5$, $ABCD$, $softmax(x)$`],
    [r`\(a_1 * b_2 * c_3\) and \(x < y\)`, r`$a_1 * b_2 * c_3$ and $x < y$`],
    [r`\(\left(\frac{a}{b}\right)\)`, r`$\left(\frac{a}{b}\right)$`],
    [r`# 求解 \(x^2\)`, r`# 求解 $x^2$`],
    [r`**当 \(n > 1\) 时**`, r`**当 $n > 1$ 时**`],
    [r`[见 \(x\)](#a)`, r`[见 $x$](#a)`],
    [r`\(速度 = 距离 / 时间\)`, r`$速度 = 距离 / 时间$`],
    ['| a | b |\n| - | - |\n' + r`| \(x\) | \(y\) |`, '| a | b |\n| - | - |\n| $x$ | $y$ |'],
  ]);
});

test('converts display formulas on lines of their own', () => {
  converts([
    ['前文\n\n\\[\nE = mc^2\n\\]\n\n后文', '前文\n\n$$\nE = mc^2\n$$\n\n后文'],
    ['公式如下：\n\\[\nx\n\\]\n其中', '公式如下：\n$$\nx\n$$\n其中'],
    [r`\[ E = mc^2 \]`, '$$\nE = mc^2\n$$'],
    [r`\[E = mc^2\]`, '$$\nE = mc^2\n$$'],
    ['\\[ a\n= b \\]', '$$\na\n= b\n$$'],
    ['\\[\r\nx\r\n\\]\r\n\r\n\\[ y = 1 \\]\r\n', '$$\r\nx\r\n$$\r\n\r\n$$\r\ny = 1\r\n$$\r\n'],
  ]);
});

test('converts display formulas whose lines look like other markdown', () => {
  converts([
    // A setext heading, lists and a quote to the markdown parser.
    ['\\[\n\\frac{a}{b}\n=\nc\n\\]', '$$\n\\frac{a}{b}\n=\nc\n$$'],
    ['\\[\na\n+ b\n- c\n> 0\n\\]', '$$\na\n+ b\n- c\n> 0\n$$'],
    [
      '\\[\n\\begin{aligned}\na &= b \\\\[4pt]\n\n    c &= d \\\\\n\\end{aligned}\n\\]',
      '$$\n\\begin{aligned}\na &= b \\\\[4pt]\n\n    c &= d \\\\\n\\end{aligned}\n$$',
    ],
    ['\\[\n\\text{当 \\(x\\) 时，花费 $5$}\n\\]', '$$\n\\text{当 \\(x\\) 时，花费 $5$}\n$$'],
  ]);
});

test('keeps display formulas in their list item or quote', () => {
  converts([
    ['1. 公式：\n\n   \\[\n   a = b\n   \\]\n\n2. 下一项', '1. 公式：\n\n   $$\n   a = b\n   $$\n\n2. 下一项'],
    ['- \\[ a = b \\]\n- 下一项', '- $$\n  a = b\n  $$\n- 下一项'],
    ['- [ ] 有 \\[ a = b \\]', '- [ ] 有\n  $$\n  a = b\n  $$'],
    ['> \\[\n> a = b\n> \\]', '> $$\n> a = b\n> $$'],
    ['> - \\[ a = b \\]', '> - $$\n>   a = b\n>   $$'],
  ]);
});

test('breaks the line around display formulas in the middle of a line', () => {
  converts([
    [r`所以 \[ x = 1 \] 成立`, '所以\n$$\nx = 1\n$$\n成立'],
    [r`**结论**：\[\alpha\]。`, '**结论**：\n$$\n\\alpha\n$$\n。'],
    [r`- 有 \[ x = 1 \] 和 \[ y = 2 \]`, '- 有\n  $$\n  x = 1\n  $$\n  和\n  $$\n  y = 2\n  $$'],
    [r`\[ x = 1 \] \[ y = 2 \]`, '$$\nx = 1\n$$\n$$\ny = 2\n$$'],
  ]);
});

test('converts display formulas in place where the line cannot be broken', () => {
  converts([
    [r`## 定理 \[ x = 1 \]`, r`## 定理 $$x = 1$$`],
    [r`**即 \[ x = 1 \]**`, r`**即 $$x = 1$$**`],
    [r`见 \[ x = 1 \] - 注`, r`见 $$x = 1$$ - 注`],
    [r`- [ ] \[ x = 1 \]`, r`- [ ] $$x = 1$$`],
    ['| a |\n| - |\n' + r`| \[ x = 1 \] |`, '| a |\n| - |\n| $$x = 1$$ |'],
  ]);
});

test('leaves code, HTML, links, images, existing math and front matter alone', () => {
  keeps([
    '用 `\\(x\\)` 表示',
    '```latex\n\\(x\\)\n\\[\ny = 1\n\\]\n```',
    '- 项\n\n  ~~~\n  \\(x\\)\n  ~~~',
    '    \\(x = 1\\)',
    '<div>\n\\(x\\)\n</div>',
    r`<a title="\(x\)">a</a>`,
    r`[a](b\(c\).md) ![\(x\)](y.png) <https://a.com/\(x\)>`,
    '$$\n\\text{if \\(x\\)}\n$$',
    r`$\text{\(x\)}$`,
    '---\ntitle: \\(x\\)\n---\n',
    '+++\ntitle = "\\(x\\)"\n+++\n',
  ]);
});

test('leaves escaped brackets that are not math alone', () => {
  keeps([
    r`引用 [\[1\]](https://a.com) 和 \[2\]，\[3, 4\]`,
    r`\[[1](https://a.com/x_y=z)\]`,
    r`\[1\]`,
    r`\[TOC\]`,
    r`\[图片\]`,
    '- \\[ \\] 待办\n- \\[x\\] 完成\n- \\[ x \\] 完成',
    r`a\[i\] = b\[j+1\]`,
    r`\[注意\] 这里 a = b`,
    r`\(见下文\) \(see below\) \(optional\)`,
    r`\(\) \[\] \[  \]`,
    // What the editor writes for a literal "[foo](bar)".
    r`\[foo]\(bar)`,
  ]);
});

test('leaves unpaired and doubly escaped delimiters alone', () => {
  keeps([
    r`只有 \(x 没有结尾`,
    r`只有 x\) 没有开头`,
    r`\[ x = 1`,
    r`\(x\] \[y\)`,
    'a \\(x\n\ny\\) b',
    '\\[\n\n```\nx = 1\n```\n\n\\]',
    r`\\(x\\) \\[y = 1\\]`,
    r`换行 \\[4pt] 和 \\[2pt]`,
  ]);
});

test('an unpaired delimiter does not affect the formulas after it', () => {
  converts([
    [r`\[foo]\(bar) 和 \(x\)`, r`\[foo]\(bar) 和 $x$`],
    [r`\[注\] 当 \(x = 1\) 时`, r`\[注\] 当 $x = 1$ 时`],
    [r`\[当 \(\alpha = 1\) 时\]`, r`\[当 $\alpha = 1$ 时\]`],
    ['见 \\[1]\n\n\\[\nx\n\\]', '见 \\[1]\n\n$$\nx\n$$'],
  ]);
});

test('keeps literal dollar signs from pairing up with the new ones', () => {
  converts([
    [r`单价 $5，即 \(p = 5\)`, r`单价 \$5，即 $p = 5$`],
    [r`\(p\) 从 \$5 起`, r`$p$ 从 \$5 起`],
    ['花费 $5\n\n另有 \\(x\\)', '花费 $5\n\n另有 $x$'],
  ]);
});

test('skips formulas that would not survive, and says so', () => {
  for (const text of [r`\(\text{花费 $5$}\)`, r`\(a \text{ if \(b\)}\)`, r`\[ x = \text{$$} \]`, r`\(a\)$b$`]) {
    const { changes, converted, skipped } = convertMathDelimiters(text);
    assert.deepEqual({ changes, converted, skipped }, { changes: [], converted: 0, skipped: 1 }, text);
  }
});

test('counts formulas and offsets changes past front matter', () => {
  const text = '---\na: 1\n---\n\n\\(x\\) 和 \\(y\\)\n';
  const { changes, converted, skipped } = convertMathDelimiters(text);
  assert.equal(applyChanges(text, changes), '---\na: 1\n---\n\n$x$ 和 $y$\n');
  assert.deepEqual({ converted, skipped }, { converted: 2, skipped: 0 });
});

test('random documents only change at their formulas', () => {
  // Each piece with what it should become. Anything else changing is a side effect.
  const inline: [string, string][] = [
    ['文字', '文字'],
    ['**粗体**', '**粗体**'],
    [r`\(x\)`, '$x$'],
    [r`\( a_1 + b_2 \)`, '$a_1 + b_2$'],
    [r`\(\frac{1}{2}\)`, r`$\frac{1}{2}$`],
    ['`' + r`\(code\)` + '`', '`' + r`\(code\)` + '`'],
    ['$old_1$', '$old_1$'],
    [r`\[1\]`, r`\[1\]`],
    [r`[\[2\]](https://a.com/b_c)`, r`[\[2\]](https://a.com/b_c)`],
    [r`\\(z\\)`, r`\\(z\\)`],
    [r`\[foo]`, r`\[foo]`],
    [r`5\)`, r`5\)`],
  ];
  const blocks: [string, string][] = [
    ['\\[\n\\frac{a}{b}\n=\nc\n\\]', '$$\n\\frac{a}{b}\n=\nc\n$$'],
    [r`\[ E = mc^2 \]`, '$$\nE = mc^2\n$$'],
    ['```\n\\(x\\)\n\\[\ny\n\\]\n```', '```\n\\(x\\)\n\\[\ny\n\\]\n```'],
    ['$$\nold\n$$', '$$\nold\n$$'],
    ['> \\[\n> q\n> \\]', '> $$\n> q\n> $$'],
    ['1. 项\n   \\[\n   l\n   \\]', '1. 项\n   $$\n   l\n   $$'],
    ['# 标题', '# 标题'],
  ];
  let seed = 7;
  const random = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return Math.floor((seed / 2 ** 31) * n);
  };
  for (let i = 0; i < 1500; i++) {
    const parts = Array.from({ length: 1 + random(5) }, (): [string, string] => {
      if (random(3) === 0) {
        return blocks[random(blocks.length)];
      }
      const words = Array.from({ length: 1 + random(6) }, () => inline[random(inline.length)]);
      return [words.map((w) => w[0]).join(' '), words.map((w) => w[1]).join(' ')];
    });
    const from = parts.map((p) => p[0]).join('\n\n');
    assert.equal(convert(from), parts.map((p) => p[1]).join('\n\n'), from);
  }
});
