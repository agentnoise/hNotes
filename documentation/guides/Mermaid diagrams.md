# Mermaid diagrams

Write a diagram as text, and hnotes draws it below: flowcharts, sequence diagrams, Gantt charts, mind maps, pie charts and more.

## Make one

Type `/` and pick **Mermaid Diagram** to start from a small flowchart, or make a code block with the language `mermaid`:

````
```mermaid
graph TD
  A[Start] --> B{Decision}
  B -->|Yes| C[Continue]
  B -->|No| D[Stop]
```
````

The drawing changes as you type. It uses light or dark colors to match your theme.

The [Mermaid site](https://mermaid.js.org) explains how to write each kind of diagram.

## If it doesn't work

- A mistake shows as a red message in place of the drawing. Fix the text and the diagram comes back.
- A diagram inside a note that's embedded in another one shows as text. See [Embedding notes](Embedding%20notes.md).
- Links and clicks inside a diagram don't work.
