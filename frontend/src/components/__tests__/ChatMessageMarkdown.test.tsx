import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import ChatMessageMarkdown from '../ChatMessageMarkdown';

const render = (text: string) =>
  renderToStaticMarkup(
    <ChatMessageMarkdown messageId="m" isStreaming>
      {text}
    </ChatMessageMarkdown>
  );

describe('ChatMessageMarkdown images', () => {
  it('shows remote images as links instead of loading them', () => {
    const html = render('![logo](https://example.com/p.png?d=secret)');
    expect(html).not.toContain('<img');
    expect(html).toContain('href="https://example.com/p.png?d=secret"');
    expect(html).toContain('>logo</a>');
  });

  it('shows only the text of images whose source was removed', () => {
    // react-markdown drops data: URLs by default.
    const html = render('![dot](data:image/png;base64,AAAA)');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('href=""');
    expect(html).toContain('dot');
  });
});

describe('ChatMessageMarkdown citations', () => {
  it('keeps character classes in code and numbers real citations', () => {
    const html = render(
      'Strip it [^t@0].\n\n```python\nre.sub(r"[^a-z0-9]", "", s)\n```'
    );
    expect(html).toContain('[^a-z0-9]');
    expect(html).toContain('[1]');
  });

  it('shows an answer that starts indented', () => {
    const html = render('    x = 1\n\nFact [^t@0].');
    expect(html).toContain('x = 1');
    expect(html).not.toContain('end-of-footnotes');
  });

  it('keeps the footnote definitions out of a code block still open', () => {
    const html = render('Fact [^t@0].\n\n```py\nx = 1\n');
    expect(html).not.toContain('dummy');
    expect(html).toContain('[1]');
  });
});

describe('ChatMessageMarkdown math', () => {
  it('shows a stand-alone bracket formula as display math only', () => {
    expect(render('Energy:\n\n\\[ E = mc^2 \\]\n\nDone.')).toContain(
      'katex-display'
    );
    expect(render('1. Step \\[ a^2 \\] here')).not.toContain('katex-display');
  });
});
