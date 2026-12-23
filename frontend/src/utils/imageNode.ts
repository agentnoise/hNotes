/**
 * Custom block-level image node for the hnotes editor.
 *
 * Named `image` so `tiptap-markdown` (which matches markdown specs by node
 * name) auto-applies its default `![alt](src)` serializer and markdown-it
 * handles parsing. Width and alignment are persisted via an adjacent HTML
 * comment: `![alt](src)<!--hnote-img:width=50%;alignment=center-->`. On
 * parse, a markdown-it rule + updateDOM hook convert the comment back into
 * `data-width` / `data-alignment` attributes on the `<img>` element before
 * TipTap's HTML parser runs.
 *
 * `atom: true` — the node has no editable ProseMirror content; the caption
 * is the `alt` attribute, edited inline by `ImageNodeView` via
 * `updateAttributes`. Built as a custom node (not `@tiptap/extension-image`)
 * to match the existing custom-extension pattern (wikilink, dbquery) and
 * avoid a new dependency.
 */

import { Node } from '@tiptap/core';
import { SvelteNodeViewRenderer } from 'svelte-tiptap';
import ImageNodeView from '@components/ImageNodeView.svelte';

/** `margin`: beside the paragraph above it (Notebook layout). Elsewhere it
 *  shows on the left. */
export type ImageAlignment = 'left' | 'center' | 'right' | 'margin';

export interface ImageNodeAttributes {
  src: string;
  alt: string;
  width: string;
  alignment: ImageAlignment;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    image: {
      /** Insert an image node at the current selection. */
      setImage: (attrs: {
        src: string;
        alt?: string;
        width?: string;
        alignment?: ImageAlignment;
      }) => ReturnType;
      /** Update attributes (width/alignment/caption) of the selected image. */
      updateImage: (attrs: Partial<ImageNodeAttributes>) => ReturnType;
    };
  }
}

const ALIGNMENTS: ImageAlignment[] = ['left', 'center', 'right', 'margin'];
const DEFAULT_WIDTH = '100%';
const DEFAULT_ALIGNMENT: ImageAlignment = 'left';

const HNOTE_IMG_COMMENT_RE = /^hnote-img:(.+)$/;
const HNOTE_IMG_ATTR_RE = /(\w+)=([^;\s]+)/g;

function normalizeAlignment(value: unknown): ImageAlignment {
  return ALIGNMENTS.includes(value as ImageAlignment)
    ? (value as ImageAlignment)
    : DEFAULT_ALIGNMENT;
}

function hasNonDefaultAttrs(width: string, alignment: ImageAlignment): boolean {
  return width !== DEFAULT_WIDTH || alignment !== DEFAULT_ALIGNMENT;
}

function encodeCommentAttrs(width: string, alignment: ImageAlignment): string {
  const parts: string[] = [];
  if (width !== DEFAULT_WIDTH) parts.push(`width=${width}`);
  if (alignment !== DEFAULT_ALIGNMENT) parts.push(`alignment=${alignment}`);
  return parts.join(';');
}

function parseCommentAttrs(raw: string): { width?: string; alignment?: ImageAlignment } {
  const result: { width?: string; alignment?: ImageAlignment } = {};
  let match: RegExpExecArray | null;
  HNOTE_IMG_ATTR_RE.lastIndex = 0;
  while ((match = HNOTE_IMG_ATTR_RE.exec(raw)) !== null) {
    const key = match[1];
    const val = match[2];
    if (key === 'width') result.width = val;
    if (key === 'alignment') result.alignment = normalizeAlignment(val);
  }
  return result;
}

export const ImageNode = Node.create({
  name: 'image',
  group: 'block',
  inline: false,
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      src: {
        default: '',
        parseHTML: (el) => el.getAttribute('src') ?? '',
        renderHTML: (attrs) => (attrs.src ? { src: attrs.src } : {}),
      },
      alt: {
        default: '',
        parseHTML: (el) =>
          el.getAttribute('alt') ??
          el.querySelector?.('img')?.getAttribute('alt') ??
          '',
        renderHTML: (attrs) => (attrs.alt ? { alt: attrs.alt } : {}),
      },
      width: {
        default: DEFAULT_WIDTH,
        rendered: false,
        parseHTML: (el) => el.getAttribute('data-width') ?? undefined,
      },
      alignment: {
        default: DEFAULT_ALIGNMENT,
        rendered: false,
        parseHTML: (el) => {
          const v = el.getAttribute('data-alignment');
          return v ? normalizeAlignment(v) : undefined;
        },
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'img[src]',
        getAttrs: (el) => ({
          src: (el as HTMLElement).getAttribute('src') ?? '',
          alt: (el as HTMLElement).getAttribute('alt') ?? '',
          width: (el as HTMLElement).getAttribute('data-width') || DEFAULT_WIDTH,
          alignment: normalizeAlignment(
            (el as HTMLElement).getAttribute('data-alignment'),
          ),
        }),
      },
      {
        tag: 'div.image-wrapper',
        getAttrs: (el) => {
          const node = el as HTMLElement;
          const img = node.querySelector('img');
          if (!img) return false;
          const alignClass = Array.from(node.classList).find((c) =>
            c.startsWith('image-align-'),
          );
          return {
            src: img.getAttribute('src') ?? '',
            alt: img.getAttribute('alt') ?? '',
            width: img.getAttribute('data-width') || img.style.width || DEFAULT_WIDTH,
            alignment: normalizeAlignment(
              img.getAttribute('data-alignment') ??
                alignClass?.replace('image-align-', ''),
            ),
          };
        },
      },
    ];
  },

  renderHTML({ node }) {
    const alignment = normalizeAlignment(node.attrs.alignment);
    const width =
      typeof node.attrs.width === 'string' && node.attrs.width
        ? node.attrs.width
        : DEFAULT_WIDTH;
    const imgAttrs: Record<string, string> = { src: node.attrs.src ?? '' };
    if (node.attrs.alt) imgAttrs.alt = node.attrs.alt;
    if (width !== DEFAULT_WIDTH) imgAttrs.style = `width:${width}`;
    if (alignment !== DEFAULT_ALIGNMENT) {
      imgAttrs['data-alignment'] = alignment;
    }
    const children: unknown[] = [['img', imgAttrs]];
    if (node.attrs.alt) {
      children.push(['div', { class: 'image-caption' }, node.attrs.alt]);
    }
    return [
      'div',
      { class: `image-wrapper image-align-${alignment}` },
      ...children,
    ];
  },

  addNodeView() {
    return SvelteNodeViewRenderer(ImageNodeView);
  },

  addCommands() {
    return {
      setImage:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: {
              src: attrs.src,
              alt: attrs.alt ?? '',
              width: attrs.width ?? DEFAULT_WIDTH,
              alignment: normalizeAlignment(attrs.alignment),
            },
          }),
      updateImage:
        (attrs) =>
        ({ commands }) =>
          commands.updateAttributes(this.name, attrs),
    };
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: any) {
          const alt = state.esc(node.attrs.alt || '');
          const src = (node.attrs.src || '').replace(/[\(\)]/g, '\\$&');
          state.write(`![${alt}](${src})`);
          if (hasNonDefaultAttrs(node.attrs.width, node.attrs.alignment)) {
            const enc = encodeCommentAttrs(node.attrs.width, node.attrs.alignment);
            state.write(`<!--hnote-img:${enc}-->`);
          }
          // Or the next block is written on the same line, and is read back
          // as plain text.
          state.closeBlock(node);
        },
        parse: {
          setup(this: { editor: any; options: any }, md: any) {
            md.inline.ruler.after('image', 'hnote_img_comment', hnoteImgCommentRule);
            md.renderer.rules.hnote_img_comment = (tokens: any[], idx: number) => {
              const attrs = tokens[idx].meta?.attrs;
              if (!attrs) return '';
              return `<span data-hnote-img="${attrs.replace(/"/g, '&quot;')}"></span>`;
            };
          },
          updateDOM(this: { editor: any; options: any }, element: HTMLElement) {
            const spans = element.querySelectorAll('span[data-hnote-img]');
            spans.forEach((span) => {
              const img = span.previousElementSibling;
              if (img && img.tagName === 'IMG') {
                const attrs = parseCommentAttrs(span.getAttribute('data-hnote-img') ?? '');
                if (attrs.width) img.setAttribute('data-width', attrs.width);
                if (attrs.alignment) {
                  img.setAttribute('data-alignment', attrs.alignment);
                }
              }
              span.remove();
            });
          },
        },
      },
    };
  },
});

function hnoteImgCommentRule(state: any, silent: boolean): boolean {
  const start = state.pos;
  if (state.src.charCodeAt(start) !== 0x3C /* < */) return false;
  if (state.src.substring(start, start + 4) !== '<!--') return false;

  const end = state.src.indexOf('-->', start + 4);
  if (end === -1) return false;

  const commentContent = state.src.substring(start + 4, end).trim();
  const match = HNOTE_IMG_COMMENT_RE.exec(commentContent);
  if (!match) return false;

  if (silent) return true;

  const token = state.push('hnote_img_comment', '', 0);
  token.meta = { attrs: match[1] };
  state.pos = end + 3;
  return true;
}
