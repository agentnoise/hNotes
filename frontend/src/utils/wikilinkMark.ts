/**
 * WikilinkMark — Custom TipTap Mark for [[wikilink]] syntax.
 *
 * Provides proper round-trip serialization between the editor's document
 * model and markdown, fixing the case where tiptap-markdown would
 * escape `[[` as `\[\[` on save.
 *
 * The mark:
 * - Parses <a class="wikilink" data-wikilink="..."> from HTML (markdown-it output)
 * - Renders as <a class="wikilink" data-wikilink="..."> in the editor
 * - Serializes to [[target]] in markdown (NOT \[\[target]])
 * - Uses a markdown-it inline rule for parsing [[target]] syntax on load
 * - Is not inclusive: typing after a wikilink does not continue the mark
 * - Excludes the Link mark to prevent autolink conflicts
 *
 * Pure TypeScript — no Svelte dependencies.
 */

import { Mark } from '@tiptap/core';

import { encodePathSegments } from '@api/url';

/**
 * Encode a wikilink target for use in a URL path.
 * Delegates to `encodePathSegments` so path-based wikilinks like
 * [[folder/note]] produce /notes/folder/note instead of
 * /notes/folder%2Fnote. Kept as a named wrapper because its dedicated
 * regression tests (`wikilinkMark.test.ts`) document the path-based
 * encoding contract independently of the shared helper.
 */
export function encodeWikilinkPath(target: string): string {
  return encodePathSegments(target);
}


/**
 * Markdown-it inline rule for parsing [[wikilink]] syntax.
 * Converts [[target]] into <a> elements with data-wikilink attribute
 * for TipTap's HTML parsing pipeline.
 *
 * This rule must be registered before the 'link' rule so that
 * [[...]] is matched before standard markdown link syntax.
 */
function wikilinkInlineRule(state: any, silent: boolean): boolean {
  const start = state.pos;
  const max = state.posMax;

  // Need at least 4 characters: [[X]]
  if (start + 4 > max) return false;

  // Check for [[
  if (
    state.src.charCodeAt(start) !== 0x5b /* [ */ ||
    state.src.charCodeAt(start + 1) !== 0x5b /* [ */
  ) {
    return false;
  }

  // Find closing ]]
  let pos = start + 2;
  let closeIndex = -1;
  while (pos < max - 1) {
    if (
      state.src.charCodeAt(pos) === 0x5d /* ] */ &&
      state.src.charCodeAt(pos + 1) === 0x5d /* ] */
    ) {
      closeIndex = pos;
      break;
    }
    pos++;
  }

  // No closing ]] found
  if (closeIndex === -1) return false;

  const content = state.src.slice(start + 2, closeIndex);

  // Don't allow empty wikilinks
  if (!content) return false;

  // Support Obsidian-style aliases: `[[target|Display Text]]`. The part before
  // the first `|` is the resolvable target (a path or name); the part after is
  // the visible label. Without a pipe, target and display are the same.
  const pipeIndex = content.indexOf('|');
  const target = pipeIndex >= 0 ? content.slice(0, pipeIndex) : content;
  const display = pipeIndex >= 0 ? content.slice(pipeIndex + 1) : content;
  // A pipe with an empty target (`[[|x]]`) is malformed — reject it.
  if (!target) return false;
  const label = display || target;

  if (!silent) {
    const tokenOpen = state.push('wikilink_open', 'a', 1);
    tokenOpen.attrSet('class', 'wikilink');
    tokenOpen.attrSet('data-wikilink', target);

    const tokenText = state.push('text', '', 0);
    tokenText.content = label;

    state.push('wikilink_close', 'a', -1);
  }

  state.pos = closeIndex + 2;
  return true;
}

/**
 * WikilinkMark — TipTap Mark for [[wikilink]] syntax.
 *
 * Provides:
 * - parseHTML: matches <a data-wikilink="..."> elements from HTML
 * - renderHTML: outputs <a class="wikilink" data-wikilink="..."> in the editor
 * - markdown serialization: outputs [[target]] (not \[\[target]])
 * - markdown parsing: via markdown-it inline rule for [[target]] → HTML
 * - inclusive: false so typing after a wikilink does not continue the mark
 * - excludes: 'link' to prevent autolink conflicts inside wikilinks
 */
export const WikilinkMark = Mark.create({
  name: 'wikilink',

  /**
   * Not inclusive — typing after a wikilink should produce plain text,
   * not continue the wikilink mark.
   */
  inclusive: false,

  /**
   * The wikilink mark excludes the Link mark.
   * This prevents autolink from creating links inside wikilinks.
   */
  excludes: 'link',

  addAttributes() {
    return {
      target: {
        default: null,
        parseHTML: (element: HTMLElement) => element.getAttribute('data-wikilink'),
        renderHTML: (attributes: Record<string, string>) => {
          if (!attributes.target) return {};
          return { 'data-wikilink': attributes.target };
        },
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'a[data-wikilink]',
      },
    ];
  },

  renderHTML({ HTMLAttributes }: { HTMLAttributes: Record<string, string> }) {
    const target = HTMLAttributes['data-wikilink'] || '';
    if (!target) {
      return ['span', { class: 'wikilink' }, 0];
    }
    return [
      'a',
      {
        ...HTMLAttributes,
        class: 'wikilink',
        'data-wikilink': target,
        href: `/notes/${encodeWikilinkPath(target)}`,
      },
      0,
    ];
  },

  /**
   * Register markdown serialization and parsing rules for tiptap-markdown.
   *
   * Serialization: outputs [[target]] without escaping brackets.
   * Parsing: uses markdown-it inline rule to convert [[target]] → HTML
   * before TipTap's HTML parser processes it.
   */
  addStorage() {
    return {
      markdown: {
        serialize: {
          /**
           * Open marker for wikilink serialization. Prepended before the
           * marked (visible) text.
           *
           * Emits a clean `[[` when the link's target equals its visible text
           * (so a plain `[[Note]]` round-trips unchanged), and `[[<target>|`
           * when they differ — carrying the disambiguating path as an
           * Obsidian-style alias so `[[folder/Task|Task]]` resolves to that
           * specific Task rather than the first one named "Task".
           *
           * tiptap-markdown supports a function `open` and invokes it as
           * `(state, mark, parent, index)`; `parent.child(index).text` is the
           * visible text this mark wraps.
           */
          open: (
            _state: unknown,
            mark: { attrs?: { target?: string } },
            parent: { child: (i: number) => { text?: string } },
            index: number,
          ): string => {
            const target = mark.attrs?.target ?? '';
            const display = parent.child(index)?.text ?? '';
            return !target || target === display ? '[[' : `[[${target}|`;
          },
          /**
           * Close marker for wikilink serialization.
           * Appended after the marked text.
           */
          close: ']]',
          // NOTE: `expelEnclosingWhitespace` is intentionally NOT set. In
          // tiptap-markdown it stashes `info.open` as a delimiter and later
          // calls `trimInline`, which uses `delimiter.length` and substring
          // math on it. That only works when `open` is a string — with our
          // function `open` (needed to emit `[[target|display]]`), `.length`
          // becomes the function's arity and eats surrounding characters,
          // corrupting the output. Wikilinks are always inserted/parsed tight
          // (no enclosing whitespace), so expelling it buys us nothing here.
        },
        parse: {
          /**
           * Setup: register the wikilink inline rule with markdown-it
           * before the 'link' rule so [[...]] is matched first.
           *
           * tiptap-markdown calls setup.call({ editor, options }, mdInstance)
           * so the first parameter IS the markdown-it instance directly.
           */
          setup(md: any) {
            // Insert before 'link' rule so wikilinks are matched first
            md.inline.ruler.before('link', 'wikilink', wikilinkInlineRule);
          },
        },
      },
    };
  },
});
