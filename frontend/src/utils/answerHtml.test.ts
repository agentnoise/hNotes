import { describe, expect, it } from 'vitest';
import { answerHtml } from '@utils/answerHtml';

describe('answerHtml', () => {
  it('renders Markdown', () => {
    expect(answerHtml('Maybe **this**.\n\n- one')).toContain('<strong>this</strong>');
    expect(answerHtml('- one')).toContain('<li>one</li>');
  });
  it('lets nothing run or load from outside', () => {
    const html = answerHtml('<script>x()</script><img src="https://e.example/a.png" onerror="x()">\n\n[a](javascript:x())\n\n![b](https://e.example/b.png)');
    expect(html).not.toMatch(/script|onerror|e\.example/);
  });
});
