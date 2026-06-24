# Math (KaTeX)

Write math in notes with standard `$…$` / `$$…$$` syntax; it renders with KaTeX
in the editor and round-trips through the `.md` file (§52, Phase 1).

## Syntax

| Write | Renders |
|---|---|
| `$x^2 + y^2 = z^2$` | Inline math, in the flow of a sentence. |
| `$$\n\int_0^1 x\,dx\n$$` | A centered block formula (also accepts single-line `$$ … $$`). |

## How to insert

- **Inline**: type `$`, the LaTeX, and a closing `$` — when you close it, it
  renders.
- **Block**: type `$$` on an empty line to open an editable block, or use the
  **`/Math Block`** slash command.
- **Edit**: click a rendered formula to show its LaTeX in an editable field;
  click away (or Esc) to re-render.

## Behaviour

- Rendering is via **KaTeX**, lazy-loaded the first time a note shows math
  (~78KB gz, in its own bundle chunk — notes without math don't pay for it).
- Invalid LaTeX renders inline in red (KaTeX's `throwOnError: false`) rather than
  breaking the note.
- Math is plain markdown — no separate file kind, no API changes. The `.md`
  stays hand-editable.

## v1 limits

- No equation labels / `\tag` / `\ref` cross-references, no `\alpha`-style
  autocomplete.
- Math inside a **transclusion-embedded** note (or other `renderMarkdown`
  output) isn't rendered yet — that path is synchronous and needs a sync KaTeX
  hook (a follow-up). Math in the editor itself is fully rendered.

## Implementation

- Nodes + markdown round-trip: `frontend/src/utils/mathNodes.ts`
  (`MathInline`, `MathBlock`). Registered in `@utils/editorConfig.ts`.
- Lazy loader: `frontend/src/utils/katexLoader.ts` (`loadKatex`, `renderMath`).
- Renderer: `frontend/src/components/MathNodeView.svelte` (rendered ⇄ editable).
