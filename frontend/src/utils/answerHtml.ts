/** A chat answer as HTML to show: its Markdown rendered and cleaned, so that
 *  nothing in it can run or load anything from outside. */
import { marked } from 'marked';
import { sanitizePluginHtml } from '@utils/pluginFenceRenderers';

export function answerHtml(markdown: string): string {
  return sanitizePluginHtml(marked.parse(markdown, { async: false, gfm: true }));
}
