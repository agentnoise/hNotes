/**
 * Custom block-level image node for the hnotes editor.
 *
 * Named `image` so `tiptap-markdown` (which matches markdown specs by node
 * name) auto-applies its default `![alt](src)` serializer and markdown-it
 * handles parsing — no custom round-trip code needed. `width` and
 * `alignment` are editor-only attributes: standard markdown has no syntax
 * for them, so they are intentionally dropped when serializing to markdown
 * and reset to defaults when parsing back (documented behaviour).
 *
 * `atom: true` — the node has no editable ProseMirror content; the caption
 * is the `alt` attribute, edited inline by `ImageNodeView` via
 * `updateAttributes`. Built as a custom node (not `@tiptap/extension-image`)
 * to match the existing custom-extension pattern (wikilink, dbquery) and
 * avoid a new dependency.
 */

import { Node, mergeAttributes } from '@tiptap/core';
import { SvelteNodeViewRenderer } from 'svelte-tiptap';
import ImageNodeView from '@components/ImageNodeView.svelte';

export type ImageAlignment = 'left' | 'center' | 'right';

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

const ALIGNMENTS: ImageAlignment[] = ['left', 'center', 'right'];

function normalizeAlignment(value: unknown): ImageAlignment {
  return ALIGNMENTS.includes(value as ImageAlignment)
    ? (value as ImageAlignment)
    : 'left';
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
      // Editor-only: not serialized to markdown.
      width: {
        default: '100%',
        rendered: false,
      },
      alignment: {
        default: 'left',
        rendered: false,
      },
    };
  },

  parseHTML() {
    return [
      { tag: 'img[src]' },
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
            width: img.style.width || '100%',
            alignment: normalizeAlignment(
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
        : '100%';
    const children: unknown[] = [
      [
        'img',
        mergeAttributes(
          { src: node.attrs.src ?? '' },
          node.attrs.alt ? { alt: node.attrs.alt } : {},
          { style: `width:${width}` },
        ),
      ],
    ];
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
              width: attrs.width ?? '100%',
              alignment: normalizeAlignment(attrs.alignment),
            },
          }),
      updateImage:
        (attrs) =>
        ({ commands }) =>
          commands.updateAttributes(this.name, attrs),
    };
  },
});
