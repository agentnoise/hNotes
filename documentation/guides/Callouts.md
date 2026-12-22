# Callouts and summary blocks

Highlighted boxes with a type and an optional title, for chapter summaries,
warnings, open questions and quotes. They use the Obsidian callout syntax, so
the file stays plain markdown: any other viewer shows an ordinary blockquote,
and callouts written in Obsidian open here unchanged.

## Syntax

```markdown
> [!summary] Chapter 3 — Primordial debt
> Debt came before money.
>
> Any blocks work inside: lists, **bold**, [[wikilinks]], more callouts.
```

- The first line is `> [!type]`, optionally followed by a title.
- A fold marker (`[!note]-` or `[!note]+`) and the type's capitalisation are
  kept exactly as written. Folding itself isn't implemented yet; folded
  callouts show open.
- A blockquote that starts with a literal `[!…]` the editor typed is escaped
  (`\[!note]`), so an ordinary quote never turns into a callout by accident.

## Types

The picker offers `note`, `summary`, `info`, `tip`, `warning`, `danger`,
`question` and `quote`. Obsidian's other names are styled like their closest
match (`abstract`/`tldr` → summary, `success`/`hint` → tip, `bug`/`error` →
danger, `faq` → question, `cite` → quote…). Any other type is kept as written
and shown in the note style. Colours come from each theme's semantic tokens.

## Editing

- **Insert**: the `/Callout` or `/Summary` slash command wraps the current
  paragraph.
- **Type and title**: change the type in the header's picker; type the title
  next to it. Enter (or ↓) in the title moves into the body.
- **Leave**: press Enter on an empty last line to continue below the callout.
- **Remove**: the × in the header unwraps the callout and keeps its text.

## Implementation

`@utils/calloutNode.ts` (`CalloutNode`, registered in `editorConfig.ts`): a
markdown-it core rule tags `> [!type]` blockquotes, which render as
`<div data-callout>` and parse into a `callout` node (`content: 'block+'`,
attrs `type`, `fold`, `title`). The serializer writes the marker line and the
content under `> `. Round trips are exact — covered by `calloutNode.test.ts` and
the rewrite-on-open regression test. Node view: `CalloutNodeView.svelte`.
