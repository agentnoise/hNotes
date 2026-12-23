# Math

Write formulas in your notes in LaTeX, and see them drawn as math.

## Write a formula

- **In a sentence:** type `$`, the formula, and a closing `$`. For example, `$x^2 + y^2 = z^2$`.
- **On its own line:** type `$$` on an empty line, or type `/` and pick **Math Block**.

Click a formula to change it. Click away or press Esc to see it drawn again.

In the file, a formula on its own line looks like this:

```
$$
\int_0^1 x\,dx
$$
```

A formula with a mistake in it shows in red. hnotes draws math with KaTeX: its site lists the [functions you can use](https://katex.org/docs/supported.html).

## What isn't supported

- Numbering formulas and referring to them (`\label`, `\ref`).
- Math inside a note that's embedded in another one: it shows as LaTeX there. See [Embedding notes](Embedding%20notes.md).
