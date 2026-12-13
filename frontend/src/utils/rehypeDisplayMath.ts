import type { Element, Root } from 'hast';
import { visit } from 'unist-util-visit';

/**
 * Show `\[...\]` formulas that stand alone in their paragraph as display math.
 *
 * normalizeMathDelimiters writes `\[...\]` as one-line `$$\displaystyle ...$$`,
 * which keeps lists, quotes and tables intact but parses as inline math. A
 * formula that is the whole paragraph is display math, so it is marked as such
 * before rehype-katex renders it; inside text, lists or tables it stays inline.
 */
const rehypeDisplayMath = () => (tree: Root) => {
  visit(tree, 'element', (paragraph: Element) => {
    if (paragraph.tagName !== 'p') {
      return;
    }
    const children = paragraph.children.filter(
      (child) => !(child.type === 'text' && child.value.trim() === '')
    );
    const [only] = children;
    if (
      children.length !== 1 ||
      only.type !== 'element' ||
      only.tagName !== 'code'
    ) {
      return;
    }
    const classes = only.properties.className;
    const text = only.children[0];
    if (
      Array.isArray(classes) &&
      classes.includes('math-inline') &&
      text?.type === 'text' &&
      text.value.startsWith('\\displaystyle')
    ) {
      only.properties.className = classes.map((name) =>
        name === 'math-inline' ? 'math-display' : name
      );
    }
  });
};

export default rehypeDisplayMath;
