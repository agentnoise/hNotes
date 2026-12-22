# 3D model viewer

The **3D model viewer** plugin shows `.stl` and `.3mf` files from your workspace in 3D, so you can turn them around and zoom in: open them from the file tree, or show them in a note beside print logs and project notes.

## Set it up

Install `model-viewer.zip` (built from `plugins/model-viewer` in the [plugin repo](https://github.com/agentnoise/hnotes-plugins)) in Settings → Plugins and enable it. See [Plugins](Plugins.md). It asks only to read workspace files.

## Open a model from the file tree

With version 1.2 (hnotes 0.60 or later), while the plugin is enabled in the workspace, `.stl` and `.3mf` files appear in the file tree. Click one and it opens as a page of its own, filling the main area like a PDF. On that page the wheel zooms straight away.

## Show a model in a note

Type `/` and choose **Insert 3D model**, or write a `model` block with the file's path:

````
```model
base.stl
```
````

- A bare name (`base.stl`) is the file beside the note.
- `Projects/Lamp/base.stl` or `/base.stl` is counted from the top of the workspace.
- `./parts/base.stl` and `../Shared/x.3mf` are counted from the note's folder.

Optional lines after the path:
- `color: #d9824a`: the model's colour.
- `height: 500`: the viewer's height in pixels (150–1200).
- `up: y`: for models made with Y up (the default is Z up, as in slicers).

## Using it

- Drag to turn the model; right-drag or Shift-drag to move it.
- Click the viewer first, then use the wheel (or pinch) to zoom. Before the click, the wheel scrolls the note as usual.
- **Reset** (or a double-click) brings back the starting view.
- The header shows the number of triangles and the model's size in millimetres.

## Good to know

- Files can be up to 128 MB with version 1.1 (on hnotes 0.58 or later; version 1.0 stops at 32 MB). A 50 MB STL loads in a few seconds. Binary and text STL work, as do 3MF files with several objects (from PrusaSlicer, Bambu Studio and Orca).
- A missing file, or a file that isn't a model, is reported in the block.
- The viewer follows the light or dark theme, including when you switch.
