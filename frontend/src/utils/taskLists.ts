/**
 * Task-list (checkbox) fixes for the editor.
 *
 * BulletToTask — typing `[ ] ` or `[x] ` at the start of a bullet item turns
 * that item into a checkbox, so `- [ ] Buy oil` typed in one go makes a task.
 *
 * TaskItem's own rule only fires at the start of a plain paragraph: `- `
 * makes a bullet list first, and a task item can't be wrapped inside a
 * bullet item, so the brackets used to stay as text and save as `- \[ \]`.
 *
 * The item is converted with `toggleTaskList`: a one-item bullet list
 * becomes a task list; inside a longer list the item is split out into its
 * own task list between the bullets around it.
 */
import { Extension, InputRule } from '@tiptap/core';

/**
 * TightTaskLists — task lists keep their tight/loose spacing on save.
 *
 * tiptap-markdown gives bullet and numbered lists a `tight` attribute (read
 * from the parsed HTML: tight when the items hold no `<p>`), and its list
 * serializer writes tight lists without blank lines. Task lists never got the
 * attribute, so every save spread them out (`- [ ] a\n\n- [ ] b`). Same
 * attribute, same rule: tight by default, loose lists stay loose.
 */
export const TightTaskLists = Extension.create({
  name: 'tightTaskLists',

  addGlobalAttributes() {
    return [
      {
        types: ['taskList'],
        attributes: {
          tight: {
            default: true,
            parseHTML: (element: HTMLElement) =>
              element.getAttribute('data-tight') === 'true' || !element.querySelector('p'),
            renderHTML: (attributes: Record<string, unknown>) =>
              attributes.tight ? { class: 'tight', 'data-tight': 'true' } : {},
          },
        },
      },
    ];
  },
});

/** `[ ] `, `[x] `, `[X] ` or `[] ` at the start of a textblock. */
export const BULLET_TASK_INPUT = /^\s*\[([ xX])?\]\s$/;

export const BulletToTask = Extension.create({
  name: 'bulletToTask',

  addInputRules() {
    return [
      new InputRule({
        find: BULLET_TASK_INPUT,
        handler: ({ state, range, match, chain }) => {
          const $from = state.doc.resolve(range.from);
          // A paragraph that is the first child of a bullet list item.
          if ($from.depth < 3 || $from.parent.type.name !== 'paragraph') return null;
          if ($from.node(-1).type.name !== 'listItem' || $from.index(-1) !== 0) return null;
          if ($from.node(-2).type.name !== 'bulletList') return null;
          const checked = (match[1] ?? ' ').toLowerCase() === 'x';
          chain()
            .deleteRange(range)
            .toggleTaskList()
            .updateAttributes('taskItem', { checked })
            .run();
        },
      }),
    ];
  },
});
