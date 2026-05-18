/**
 * Sanitize a search snippet string from the backend, preserving only <mark> tags.
 *
 * The backend returns snippet strings with <mark>...</mark> tags to highlight
 * matching terms. This function uses DOMPurify to strip all HTML tags except
 * <mark>, then adds a CSS class for styling, making the output safe to render
 * with {@html}. Regex-based HTML sanitization is fundamentally unsafe —
 * crafted inputs like `<mark/onmouseover=alert(1)>` can bypass regex filters.
 *
 * @param snippet - Raw snippet string from the search API
 * @returns Sanitized HTML string safe for {@html} rendering
 */
import DOMPurify from 'dompurify';

export function sanitizeSnippet(snippet: string): string {
  const sanitized = DOMPurify.sanitize(snippet, {
    ALLOWED_TAGS: ['mark'],
    ALLOWED_ATTR: [],
  });
  return sanitized.replace(/<mark>/g, '<mark class="search-highlight">');
}