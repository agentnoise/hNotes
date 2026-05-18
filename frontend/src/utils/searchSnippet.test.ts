import { describe, it, expect } from 'vitest';
import { sanitizeSnippet } from './searchSnippet';

describe('sanitizeSnippet', () => {
  it('preserves <mark> tags and adds CSS class', () => {
    const input = 'This is a <mark>test</mark> snippet';
    const result = sanitizeSnippet(input);
    expect(result).toBe('This is a <mark class="search-highlight">test</mark> snippet');
  });

  it('preserves multiple <mark> tags', () => {
    const input = '<mark>first</mark> and <mark>second</mark>';
    const result = sanitizeSnippet(input);
    expect(result).toBe('<mark class="search-highlight">first</mark> and <mark class="search-highlight">second</mark>');
  });

  it('strips non-mark HTML tags (XSS prevention)', () => {
    const input = '<script>alert("xss")</script><mark>safe</mark>';
    const result = sanitizeSnippet(input);
    expect(result).not.toContain('<script>');
    expect(result).not.toContain('</script>');
  });

  it('strips script tags making injected code non-executable', () => {
    const input = '<script>alert(1)</script>';
    const result = sanitizeSnippet(input);
    expect(result).not.toContain('<script');
  });

  it('strips div, span, and other tags', () => {
    const input = '<div><span><mark>highlighted</mark></span></div>';
    const result = sanitizeSnippet(input);
    expect(result).toContain('highlighted');
    expect(result).not.toContain('<div>');
    expect(result).not.toContain('<span>');
  });

  it('strips anchor tags to prevent link injection', () => {
    const input = '<a href="javascript:alert(1)"><mark>click</mark></a>';
    const result = sanitizeSnippet(input);
    expect(result).not.toContain('<a');
    expect(result).not.toContain('javascript:');
  });

  it('handles snippet with no markup', () => {
    const input = 'Plain text without any markup';
    const result = sanitizeSnippet(input);
    expect(result).toBe('Plain text without any markup');
  });

  it('handles empty string', () => {
    expect(sanitizeSnippet('')).toBe('');
  });

  it('strips img tags', () => {
    const input = '<img src="x" onerror="alert(1)"><mark>text</mark>';
    const result = sanitizeSnippet(input);
    expect(result).not.toContain('<img');
    expect(result).not.toContain('onerror');
  });

  it('strips self-closing tags like br and hr', () => {
    const input = 'line1<br>line2<hr><mark>text</mark>';
    const result = sanitizeSnippet(input);
    expect(result).not.toContain('<br>');
    expect(result).not.toContain('<hr>');
  });

  it('preserves closing </mark> tags', () => {
    const input = '<mark>open</mark>';
    const result = sanitizeSnippet(input);
    expect(result).toBe('<mark class="search-highlight">open</mark>');
  });

  it('strips attributes from mark tags', () => {
    const input = '<mark class="foo">test</mark>';
    const result = sanitizeSnippet(input);
    expect(result).not.toContain('class="foo"');
    expect(result).not.toContain('onmouseover');
  });

  it('blocks mark tag with event handler (XSS bypass via slash)', () => {
    const input = '<mark/onmouseover=alert(1)>test</mark>';
    const result = sanitizeSnippet(input);
    expect(result).not.toContain('onmouseover');
    expect(result).not.toContain('alert');
  });

  it('blocks mark tag with attribute breakout (XSS bypass via quote injection)', () => {
    const input = '<mark x="><script>alert(1)</script>">test</mark>';
    const result = sanitizeSnippet(input);
    expect(result).not.toContain('<script>');
    expect(result).not.toContain('alert(1)');
  });

  it('blocks svg-based XSS in search snippets', () => {
    const input = '<svg onload="alert(1)"><mark>test</mark></svg>';
    const result = sanitizeSnippet(input);
    expect(result).not.toContain('<svg');
    expect(result).not.toContain('onload');
  });

  it('strips style tags that could override page styling', () => {
    const input = '<style>body{display:none}</style><mark>test</mark>';
    const result = sanitizeSnippet(input);
    expect(result).not.toContain('<style>');
    expect(result).not.toContain('display:none');
  });

  it('allows only mark tags as the sole permitted HTML element', () => {
    const input = '<mark>highlighted</mark>';
    const result = sanitizeSnippet(input);
    expect(result).toBe('<mark class="search-highlight">highlighted</mark>');
  });
});