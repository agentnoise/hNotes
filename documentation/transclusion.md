# Transclusion (Note Embeds)

Embed another note — or just one of its sections — inside the current note with
`![[…]]`. The embed renders live and read-only; edit the source note and the
embed updates. The in-document complement to whiteboard note nodes (§59) — same
"reference, don't copy" idea (§61).

## Syntax

| Write | Embeds |
|---|---|
| `![[Other Note]]` | The whole note body (frontmatter stripped). |
| `![[Other Note#Heading]]` | Just that heading's section — from the heading to the next same-or-higher heading (deeper sub-headings are included). |

- The target is resolved the same way as a `[[wikilink]]` (by note name, case-
  insensitively, or by `folder/Name`).
- `#Heading` matches the heading's **visible** text, case-insensitively and
  ignoring inline markdown — e.g. `![[Note#Remove the tagline]]` matches a
  heading written `# R~~emove the tagline~~`.

## How to insert one

Type `![[` followed by the note name and `]]` — when you close the brackets it
becomes an embed. `![[Name#Section]]` adds a section anchor. Pasting or opening a
note that already contains `![[…]]` renders the embeds too (it round-trips
through markdown).

## Behaviour

- **Read-only**: the embed shows the source content; edit happens in the source
  note. A header (`⧉ Source Name › Section`) opens the source on click.
- **Live refresh**: saving the source note re-renders every embed of it.
- **Missing target / section**: renders a small inline stub
  ("Note not found" / "Section not found") instead of failing.
- **Self-embed**: `![[This Note]]` renders a "a note can't embed itself" stub.
- **Nested embeds**: an `![[…]]` *inside* an embedded note renders as a plain
  link, not a recursive embed — embeds are one level deep, which is what keeps
  cycles (A → B → A) from looping.

## v1 limits

- **Sections, not blocks** — `![[note#^blockid]]` (single-block embeds) is not
  supported.
- **Read-only** — no edit-in-place writing back to the source.
- **One level deep** — nested embeds render as links (see above).
- Insertion is by typing / markdown; there's no slash-command or note-picker for
  it yet.

## Implementation

- Node + markdown round-trip: `frontend/src/utils/transclusionNode.ts`
  (`TransclusionNode` — block atom; markdown-it block rule + `addStorage`
  serialize + an input rule). Registered in `@utils/editorConfig.ts`.
- Section slicing: `frontend/src/utils/sectionSlice.ts`
  (`stripFrontmatter`, `extractSection`, `resolveTransclusionBody`).
- Renderer: `frontend/src/components/TransclusionNodeView.svelte` — resolves via
  `resolveWikilink`, fetches with `getNote`, renders sanitized HTML through
  `renderMarkdown`; live refresh via `@stores/notesRevision.svelte`.
