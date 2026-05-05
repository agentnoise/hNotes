/**
 * Sanitize a search snippet string from the backend, preserving only <mark> tags.
 *
 * The backend returns snippet strings with <mark>...</mark> tags to highlight
 * matching terms. This function strips all HTML tags except <mark> and adds
 * a CSS class for styling, making the output safe to render with {@html}.
 *
 * @param snippet - Raw snippet string from the search API
 * @returns Sanitized HTML string safe for {@html} rendering
 */
export function sanitizeSnippet(snippet: string): string {
  // Allow only <mark> and </mark> tags; strip everything else
  const sanitized = snippet
    .replace(/<(?!\/?mark\b)[^>]*>/gi, '')
    // Wrap <mark> content with a CSS class for styling
    .replace(/<mark>/g, '<mark class="search-highlight">');
  return sanitized;
}