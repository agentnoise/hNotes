<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import {
    Canvas,
    Rect,
    Ellipse,
    IText,
    Polygon,
    Line,
    Group,
    Gradient,
    Pattern,
    ActiveSelection,
    FabricImage,
  } from 'fabric';
  import { selectByLasso, type Point2D } from './lassoMath';
  import { FreehandBrush } from './brushes/FreehandBrush';
  import {
    DEFAULT_PEN_TYPE,
    EMPTY_PEN_ADVANCED,
    PEN_PRESETS,
    PEN_TYPES,
    SIZE_PRESETS,
    type PenAdvancedOverrides,
    type PenType,
  } from './penPresets';
  import * as wbStore from '@stores/whiteboard.svelte';
  import * as wnStore from '@stores/writtenNote.svelte';
  import AssetPickerModal from '@components/AssetPickerModal.svelte';
  import { getAssetUrl } from '@utils/assetUrls';
  import { getShownTheme } from '@stores/theme.svelte';
  import { isNotebookLayout } from '@stores/layout.svelte';
  import {
    Frame,
    registerFrame,
    registerFrameIdProperty,
    isFrameObject,
  } from './Frame';
  import {
    NoteNode,
    registerNoteNode,
    registerNoteNodeProperty,
    isNoteNodeObject,
  } from './NoteNode';
  import {
    Connector,
    registerConnector,
    registerConnectorIdProperty,
    isConnectorObject,
    ensureObjectId,
  } from './Connector';
  import NotePickerModal from '@components/NotePickerModal.svelte';
  import { openTab } from '@stores/tabs.svelte';
  import { createNoteNodeOverlay, type NoteNodeOverlay } from '@hooks/useNoteNodeOverlay';
  import { getNotesRevision } from '@stores/notesRevision.svelte';
  import { RoughCanvas } from 'roughjs/bin/canvas';
  import type { SketchyFillStyle } from '@utils/roughRender';
  // migrateLegacyHatchObject is now re-exported indirectly via
  // useSketchyHelpers' migrateLegacyHatchFields. No direct import here.
  import { installRoughPatch } from '@utils/roughRenderPatch';
  import PromptModal from '@components/PromptModal.svelte';
  import { PAPERS, type Paper } from './paper';
  import WhiteboardToolbar from './WhiteboardToolbar.svelte';
  import WhiteboardPropertyBar from './WhiteboardPropertyBar.svelte';
  import WhiteboardFloatingPropertyBar from './WhiteboardFloatingPropertyBar.svelte';
  import {
    loadWhiteboardPrefs,
    saveWhiteboardPrefs,
  } from '@hooks/useWhiteboardPrefs';
  import {
    createWhiteboardViewport,
    ZOOM_STEP,
  } from '@hooks/useWhiteboardViewport';
  import { createFrameMembership } from '@hooks/useFrameMembership';
  import {
    forEachRoughTarget,
    isFabricGroup,
    migrateLegacyHatchFields,
    randomSeed,
    sketchyOptionsFor,
    syncRoughCaching,
  } from '@hooks/useSketchyHelpers';
  import { createFrameDraw, nextFrameName } from '@hooks/useFrameDraw';
  import { WhiteboardHistory } from '@hooks/useWhiteboardHistory';

  registerFrame();
  registerFrameIdProperty();
  registerNoteNode();
  registerNoteNodeProperty();
  registerConnector();
  registerConnectorIdProperty();
  // Patch fabric shape prototypes once at module load — see
  // @utils/roughRenderPatch. Idempotent (sentinel-guarded), safe under HMR.
  installRoughPatch();

  interface Props {
    path: string;
    /** §58/§59 — restricted layout for hand-written ("written") notes.
     *  'standard' keeps the existing whiteboard UX; 'handwritten'
     *  swaps the dotted bg for ruled paper, locks zoom at 1, hides
     *  shape / image / frame tools, and confines pan to the vertical
     *  axis. Read from / written to the saved JSON's `mode` field so
     *  files saved in restricted layout reload that way regardless
     *  of the caller's default.
     *  Legacy on-disk value `'notebook'` is accepted as a synonym for
     *  `'handwritten'` on the read path (see canvas-hydration block
     *  below) so files saved during the brief §58 prototype window
     *  keep opening. New saves always write `'handwritten'`. */
    mode?: 'standard' | 'handwritten';
  }
  let { path, mode: modeProp = 'standard' }: Props = $props();
  // §58 — writtenNotes and whiteboards share the same on-canvas editor
  // but live in their own stores (so a Whiteboard tab and a WrittenNote
  // tab don't trample each other's loaded data). Pick the store off
  // the file extension; the path doesn't change for the lifetime of
  // the component instance so a one-shot selection is safe.
  const isWrittenNoteFile = path.endsWith('.wnote');
  const loadFile = isWrittenNoteFile ? wnStore.loadWrittenNote : wbStore.loadWhiteboard;
  const clearFile = isWrittenNoteFile ? wnStore.clearWrittenNote : wbStore.clearWhiteboard;
  const scheduleSave = isWrittenNoteFile ? wnStore.scheduleSave : wbStore.scheduleSave;
  const flushSave = isWrittenNoteFile ? wnStore.flushSave : wbStore.flushSave;
  const isLoading = isWrittenNoteFile ? wnStore.isLoading : wbStore.isLoading;
  const isSaving = isWrittenNoteFile ? wnStore.isSaving : wbStore.isSaving;
  const isDirty = isWrittenNoteFile ? wnStore.isDirty : wbStore.isDirty;
  const getError = isWrittenNoteFile ? wnStore.getError : wbStore.getError;
  const getCurrentData = isWrittenNoteFile ? wnStore.getCurrentData : wbStore.getCurrentData;
  const getWorkspaceRoot = isWrittenNoteFile ? wnStore.getWorkspaceRoot : wbStore.getWorkspaceRoot;
  /** Effective mode after reading the saved JSON. The saved value
   *  wins over the prop so a file's own `mode` field is authoritative
   *  on reload; if missing, the prop default applies. */
  let mode = $state<'standard' | 'handwritten'>(modeProp);
  const isWrittenNote = $derived(mode === 'handwritten');
  /** What a written note is written on; saved with it. */
  let paper = $state<Paper>('lines');

  function setPaper(next: Paper): void {
    paper = next;
    persist();
  }

  type Tool = 'select' | 'pen' | 'eraser' | 'lasso' | 'rect' | 'ellipse' | 'diamond' | 'line' | 'text' | 'frame' | 'connector';

  const PALETTE = [
    '#ffffff', '#e5e7eb', '#9ca3af', '#374151',
    '#6366f1', '#dc2626', '#16a34a', '#d97706',
    '#3b82f6', '#8b5cf6', '#ec4899', '#14b8a6',
  ];

  const DASH_OPTIONS = [
    { label: 'Solid', val: null as number[] | null },
    { label: 'Dashed', val: [8, 4] as number[] },
    { label: 'Dotted', val: [2, 4] as number[] },
  ];

  // §49 — eraser tool cursor. Small SVG of an eraser-tip square so the
  // user can see exactly where the deletion will hit. URL-encoded as a
  // data URI; the trailing "8 8" places the hotspot at the centre of
  // the 16px sprite.
  const ERASER_CURSOR =
    'url(\'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><rect x="2.5" y="2.5" width="11" height="11" rx="1.5" fill="white" stroke="black" stroke-width="1.5"/></svg>\') 8 8, crosshair';

  /** §49 — pen cursor. Three concentric stroked circles sized to the
   *  active pen's width: a black outer border, a white halo, and the
   *  pen color innermost. The triple ring stays readable on any
   *  background — dark pens on light bgs, light pens on dark bgs —
   *  while the inner band still cues the user to the active color.
   *  Capped to a sensible range so giant brushes don't blow up. */
  function buildPenCursor(width: number, color: string): string {
    const r = Math.min(24, Math.max(3, Math.round(width / 2) + 2));
    // Outer border + halo add ~3px of slop on each side; leave a 1px
    // breathing margin so the cursor isn't clipped by the cursor sprite.
    const size = r * 2 + 8;
    const cx = size / 2;
    const cy = size / 2;
    const c = encodeURIComponent(color || '#000');
    // Stroke widths are stacked: each layer overwrites the inside of
    // the layer below. Keep the outer black > halo white > color
    // ordering with ~0.75px steps so each band stays visible at the
    // end. Color band lands at 3px so the pen's color reads clearly.
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
      `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="black" stroke-width="6"/>` +
      `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="white" stroke-width="4.5"/>` +
      `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${c}" stroke-width="3"/>` +
      `</svg>`;
    return `url('data:image/svg+xml;utf8,${svg}') ${cx} ${cy}, crosshair`;
  }

  let canvasEl: HTMLCanvasElement;
  let wrapEl: HTMLDivElement;
  let canvas = $state<Canvas | null>(null);
  let ready = false;

  // Dotted background — mirrors the diagram's `<Background />` from
  // @xyflow/svelte. The Fabric canvas itself is transparent (see below);
  // the dots live on the wrap div via CSS, and these vars project the
  // viewport transform onto background-position/size so the dots pan
  // and zoom in lockstep with the canvas contents.
  const BG_GAP = 20;
  /** §58 — writtenNote mode uses ruled-paper line spacing. Fixed (no
   *  zoom scaling) because zoom is locked. */
  const NOTEBOOK_LINE_GAP = 32;
  /** §58 — writtenNote ruled-line background as a CSS `url(...)`. The
   *  SVG is generated in TS with the resolved theme color baked in
   *  because data-URI SVGs don't inherit `currentColor` from the
   *  host element. Recomputed whenever the theme mode changes. */
  let writtenNoteLineBg = $state<string>('');
  let bgX = $state(0);
  let bgY = $state(0);
  let bgSize = $state(BG_GAP);

  let tool = $state<Tool>('select');
  const loading = $derived(isLoading());
  const saving = $derived(isSaving());
  const dirty = $derived(isDirty());
  const error = $derived(getError());

  // Popup / gradient / pattern state moved into WhiteboardPropertyBar
  // (the bar owns its own transient UI state). What remains here is the
  // `activeKey` bump-counter that forces every $derived reading from
  // canvas.getActiveObject() / canvas.getZoom() to re-evaluate.
  let activeKey = $state(0);

  // ── Pen prefs (§44 + §48) + global sketchy default (§45) ──
  // Persisted to localStorage via `useWhiteboardPrefs`. The hook owns
  // the storage keys and the legacy-key migration; we just keep the
  // rune state here so the rest of this component can read/write it
  // directly.
  //
  // §48 — penType + per-type widths. Each pen remembers its own last
  // size, so switching from Marker (12px) to Pencil (2px) and back
  // restores 12px. `penStyle` (solid/dashed/dotted) was dropped here:
  // FreehandBrush emits filled polygons, not stroked lines, so dash
  // patterns no longer apply.
  let penType = $state<PenType>(DEFAULT_PEN_TYPE);
  let penWidths = $state<Record<PenType, number>>({
    pen: PEN_PRESETS.pen.sizes[PEN_PRESETS.pen.defaultSize],
    pencil: PEN_PRESETS.pencil.sizes[PEN_PRESETS.pencil.defaultSize],
    marker: PEN_PRESETS.marker.sizes[PEN_PRESETS.marker.defaultSize],
    highlighter:
      PEN_PRESETS.highlighter.sizes[PEN_PRESETS.highlighter.defaultSize],
    brush: PEN_PRESETS.brush.sizes[PEN_PRESETS.brush.defaultSize],
  });
  const penWidth = $derived(penWidths[penType]);
  // §54 — per-pen-type colors. Empty slot means "use the pen's
  // preset defaultColor, falling back to the theme ink". Saves
  // empty strings out of the persisted shape via the sanitizer.
  let penColors = $state<Record<PenType, string>>({
    pen: '',
    pencil: '',
    marker: '',
    highlighter: '',
    brush: '',
  });
  function resolvePenColor(t: PenType): string {
    return penColors[t] || PEN_PRESETS[t].defaultColor || themeInk();
  }
  const penColor = $derived(resolvePenColor(penType));
  /** §57 — resolved color for every pen type, so the prop bar can
   *  render an accurate preview swatch on each pen-type button.
   *  Reading `penColors` triggers the dep so the record refreshes
   *  whenever any slot changes. */
  const penColorByType = $derived<Record<PenType, string>>({
    pen: resolvePenColor('pen'),
    pencil: resolvePenColor('pencil'),
    marker: resolvePenColor('marker'),
    highlighter: resolvePenColor('highlighter'),
    brush: resolvePenColor('brush'),
  });
  // §54 — color popup is lifted out of WhiteboardPropertyBar so the
  // C shortcut can toggle it. Bindable so swatch clicks inside the
  // popup still close it.
  let colorPopupOpen = $state<boolean>(false);
  // §55 — per-pen advanced overrides. Each slot is a partial of
  // {thinning, smoothing, streamline, easing}. Empty / missing
  // fields fall back to the pen's preset defaults at draw time.
  let penAdvanced = $state<Record<PenType, PenAdvancedOverrides>>({
    ...EMPTY_PEN_ADVANCED,
  });
  let advancedPopupOpen = $state<boolean>(false);
  const penAdvancedCurrent = $derived(penAdvanced[penType]);
  let globalSketchy = $state<boolean>(false);

  function setPenType(t: PenType): void {
    penType = t;
  }
  function setPenWidth(w: number): void {
    penWidths = { ...penWidths, [penType]: w };
  }
  function setPenColor(c: string): void {
    penColors = { ...penColors, [penType]: c };
  }
  function setPenAdvanced(overrides: PenAdvancedOverrides): void {
    penAdvanced = { ...penAdvanced, [penType]: overrides };
  }

  // §52 — undo/redo. The class itself isn't reactive; we mirror its
  // can-undo/can-redo flags into $state so the toolbar buttons disable
  // automatically. `snapshot()` is the only entry point Fabric event
  // handlers should call — it pulls the current serialize() and pushes.
  const history = new WhiteboardHistory();
  let canUndo = $state<boolean>(false);
  let canRedo = $state<boolean>(false);
  function refreshHistoryState(): void {
    canUndo = history.canUndo;
    canRedo = history.canRedo;
  }
  function snapshot(): void {
    if (!ready) return;
    history.snapshot(serialize());
    refreshHistoryState();
  }

  /** Re-hydrate the canvas from a serialized snapshot. Wrapped in
   *  `withSuppressionAsync` so the per-object `object:added` events
   *  fired during loadFromJSON don't record the replay as a new edit.
   *  Same shape as the initial load path, minus the legacy hatch
   *  migration (the saved state in the stack is already migrated). */
  async function restoreFromSnapshot(state: string): Promise<void> {
    if (!canvas) return;
    let parsed: { fabric?: object; viewport?: number[] } | null = null;
    try {
      parsed = JSON.parse(state) as { fabric?: object; viewport?: number[] };
    } catch {
      return;
    }
    if (!parsed?.fabric) return;
    await history.withSuppressionAsync(async () => {
      await canvas!.loadFromJSON(parsed!.fabric as object);
      if (Array.isArray(parsed!.viewport) && parsed!.viewport.length === 6) {
        canvas!.setViewportTransform(parsed!.viewport as any);
      }
      canvas!.backgroundColor = 'transparent';
      canvas!.requestRenderAll();
      rebuildMemberIndex();
      bumpActive();
    });
    persist();
  }

  async function undo(): Promise<void> {
    const state = history.undo();
    if (state === null) return;
    refreshHistoryState();
    await restoreFromSnapshot(state);
  }

  async function redo(): Promise<void> {
    const state = history.redo();
    if (state === null) return;
    refreshHistoryState();
    await restoreFromSnapshot(state);
  }

  // §43 frame-rename modal state. `renameFrameId` is the target frame's
  // id — we look it up at submit time so a stale reference can't
  // out-survive a delete/restore cycle between dblclick and OK.
  let renameOpen = $state<boolean>(false);
  let renameDefault = $state<string>('');
  let renameFrameId = $state<string | null>(null);

  // §64 connector-label modal state. `connectorLabelId` is the target
  // connector's hnId (looked up at submit time to defend against deletion).
  let connectorLabelOpen = $state<boolean>(false);
  let connectorLabelDefault = $state<string>('');
  let connectorLabelId = $state<string | null>(null);

  // §56 — image picker modal state. Click-to-insert: the Image
  // toolbar button (or `I` shortcut) opens the asset picker; on
  // submit we load the asset as a FabricImage and add it at the
  // canvas top-left with a sensible default scale.
  let imagePickerOpen = $state<boolean>(false);
  function addImage(): void {
    imagePickerOpen = true;
  }

  // §59 — embed a note as a node. Pick a note, then drop a NoteNode at the
  // current viewport center referencing that note's path.
  let notePickerOpen = $state<boolean>(false);
  // §59 P2 — the HTML overlay manager painting note-node markdown bodies.
  let noteOverlay: NoteNodeOverlay | null = null;

  // §64 — connector-tool drag state. `connectorFromId` is the hnId of the
  // object grabbed on mouse:down.
  let connectorFromId: string | null = null;

  /** Any object can be a connector endpoint except connectors + multi-selects. */
  function isConnectableTarget(obj: any): boolean {
    return !!obj && !isConnectorObject(obj) && obj.type !== 'activeselection';
  }

  /**
   * Topmost connectable object under a pointer event. Uses a geometric
   * hit-test (not fabric's event target) so it's unaffected by objects being
   * non-selectable during connector mode or by a dragged source.
   */
  function connectableAtPointer(e: any): any {
    if (!canvas) return null;
    const p = e.scenePoint ?? canvas.getScenePoint(e.e);
    const objs = canvas.getObjects();
    for (let i = objs.length - 1; i >= 0; i--) {
      const o = objs[i];
      if (isConnectableTarget(o) && o.visible !== false && o.containsPoint(p)) return o;
    }
    return null;
  }

  /**
   * While the connector tool is active, make existing objects non-selectable
   * (but still evented, so they remain valid drag targets). Without this,
   * fabric selects/drags the object you mouse-down on, so the mouse:up target
   * is the source rather than the object under the pointer and no link forms.
   * The original `selectable` is stashed and restored on tool exit.
   */
  function freezeSelectionForConnector(): void {
    if (!canvas) return;
    canvas.discardActiveObject();
    for (const o of canvas.getObjects()) {
      (o as any).__connSel = o.selectable;
      o.selectable = false;
    }
    canvas.requestRenderAll();
  }
  function unfreezeSelectionForConnector(): void {
    if (!canvas) return;
    for (const o of canvas.getObjects()) {
      if ((o as any).__connSel !== undefined) {
        o.selectable = (o as any).__connSel;
        delete (o as any).__connSel;
      }
    }
  }

  /** Re-route every connector attached to `obj` from its new rect. */
  function rerouteConnectorsFor(obj: any): void {
    if (!canvas || !obj?.hnId) return;
    let changed = false;
    for (const o of canvas.getObjects()) {
      if (isConnectorObject(o) && ((o as Connector).fromId === obj.hnId || (o as Connector).toId === obj.hnId)) {
        (o as Connector).updateGeometry(canvas);
        changed = true;
      }
    }
    if (changed) canvas.requestRenderAll();
  }
  function addNote(): void {
    notePickerOpen = true;
  }
  function insertNoteNode(path: string): void {
    notePickerOpen = false;
    if (!canvas || !path) return;
    const c = getViewCenter();
    const node = new NoteNode({ left: c.x - 120, top: c.y - 90, notePath: path });
    (node as any).frameId = null;
    canvas.add(node);
    canvas.setActiveObject(node);
    canvas.fire('selection:created', { selected: [node] });
    bumpActive();
    noteOverlay?.sync();
    persist();
  }
  async function insertImageFromAsset(path: string): Promise<void> {
    imagePickerOpen = false;
    if (!canvas || !path) return;
    const url = getAssetUrl(path, getWorkspaceRoot());
    try {
      const img = await FabricImage.fromURL(url, { crossOrigin: 'anonymous' });
      // Scale so the longest side is ~300px so a tall photo doesn't
      // dominate the board on first drop; the user can resize from
      // there with the normal Fabric controls.
      const maxDim = 300;
      const longest = Math.max(img.width ?? maxDim, img.height ?? maxDim);
      const scale = longest > maxDim ? maxDim / longest : 1;
      const c = getViewCenter();
      const scaledW = (img.width ?? maxDim) * scale;
      const scaledH = (img.height ?? maxDim) * scale;
      img.set({ left: c.x - scaledW / 2, top: c.y - scaledH / 2, scaleX: scale, scaleY: scale });
      // Keep the in-canvas asset path so future re-resolution (e.g.
      // moving workspaces) can rebuild the URL without re-uploading.
      (img as unknown as { assetPath?: string }).assetPath = path;
      (img as any).frameId = null;
      canvas.add(img);
      canvas.setActiveObject(img);
      bumpActive();
    } catch (err) {
      console.warn('[Whiteboard] image insert failed:', err);
    }
  }

  // §62 — re-resolve image sources from their portable `assetPath` after a
  // load. Fabric serializes each image's fully-resolved `src`, which is host-
  // and workspace-root-specific (`…/api/v1/assets/<path>?root=<abs path>`), so
  // a board synced to another machine or a moved workspace would point every
  // image at a stale URL. `assetPath` is the logical, portable path: rebuild
  // the URL against the *current* workspace root and reload the element from
  // it. Legacy boards saved before `assetPath` was persisted carry only `src`;
  // recover the logical path from it best-effort so they become portable on
  // the next save. `assetPath` is the source of truth, so we always re-resolve
  // (same-host reloads hit the browser cache and don't flash).
  async function reresolveImageAssets(): Promise<void> {
    if (!canvas) return;
    const root = getWorkspaceRoot();
    const jobs: Promise<void>[] = [];
    for (const o of canvas.getObjects()) {
      if (!(o instanceof FabricImage)) continue;
      const img = o as FabricImage & { assetPath?: string };
      if (!img.assetPath) img.assetPath = assetPathFromSrc(img.getSrc());
      if (!img.assetPath) continue;
      const url = getAssetUrl(img.assetPath, root);
      jobs.push(img.setSrc(url, { crossOrigin: 'anonymous' }).catch(() => {}));
    }
    if (jobs.length === 0) return;
    await Promise.all(jobs);
    canvas.requestRenderAll();
  }

  /** Best-effort inverse of getAssetUrl(): pull the logical asset path back
   *  out of a stored image `src`. Returns '' when `src` isn't an asset URL
   *  (e.g. a data: URL or an external image). */
  function assetPathFromSrc(src: string): string {
    const marker = '/api/v1/assets/';
    const i = src.indexOf(marker);
    if (i === -1) return '';
    const encoded = src.slice(i + marker.length).split('?')[0];
    return encoded
      .split('/')
      .map((s) => {
        try {
          return decodeURIComponent(s);
        } catch {
          return s;
        }
      })
      .join('/');
  }

  // RoughCanvas lives in onMount; bound to the same lower-canvas as
  // fabric. The prototype-level _render patch reaches it via the fabric
  // canvas's __roughCanvas stash.
  let roughCanvas: RoughCanvas | null = null;

  // Custom object fields whitelisted in canvas.toObject. The fabric.js
  // built-in props (left/top/width/height/etc.) ride along automatically;
  // these are §45-specific. `frameId` is registered globally via
  // FabricObject.customProperties in ./Frame, so it round-trips without
  // needing a listing here. `assetPath` (§62) is the *logical* asset path
  // for image objects — it must persist so a board is portable across
  // machines/workspaces; see reresolveImageAssets().
  const HNOTES_CUSTOM_PROPS = ['sketchy', 'fillStyle', 'roughSeed', 'assetPath'];

  function bumpActive(): void { activeKey++; }

  function getActiveObj() {
    void activeKey;
    return canvas?.getActiveObject() ?? null;
  }
  const activeObj = $derived(getActiveObj());

  // Hide the per-object inspector only for multi-select (Fabric's
  // ActiveSelection). Plain Groups are legitimate single-object
  // selections (the arrow tool builds a Group of [shaft, head]; the
  // legacy Group button wraps multiple objects in a Group + frame).
  // The setters already handle Groups — setFillStyle / toggleSketchy
  // iterate children via forEachRoughTarget — so the gate was the
  // only thing missing.
  const isMultiSelect = $derived(activeObj?.type === 'activeselection');
  // §64 — a selected connector only supports stroke styling, so the property
  // bar hides fill/fill-style/sketchy/gradient/pattern for it.
  const isConnectorSel = $derived(isConnectorObject(activeObj));

  const curFill = $derived(typeof (activeObj as any)?.fill === 'string' ? (activeObj as any).fill : '');
  const curFillStyle = $derived<SketchyFillStyle>(
    ((activeObj as any)?.fillStyle as SketchyFillStyle | undefined) ?? 'solid',
  );
  const curSketchy = $derived<boolean>(Boolean((activeObj as any)?.sketchy));
  const curStroke = $derived(typeof (activeObj as any)?.stroke === 'string' ? (activeObj as any).stroke : '');
  const curOpacity = $derived(((activeObj as any)?.opacity ?? 1) * 100);
  const curStrokeWidth = $derived((activeObj as any)?.strokeWidth ?? 2);

  // ── Frame membership index ──
  // Pulled into `useFrameMembership` so the pure walks (rebuild,
  // find-owning) get unit-tested without spinning up fabric. The hook
  // owns the two maps; we keep aliases here so the existing call sites
  // (rebuildMemberIndex, frameMemberIndex.get(...), etc.) read the
  // same way they did pre-extraction.
  const frameMembership = createFrameMembership();
  const frameMemberIndex = frameMembership.memberIndex;
  const frameDragStash = frameMembership.dragStash;
  function rebuildMemberIndex(): void {
    frameMembership.rebuild(canvas);
  }
  function findOwningFrame(obj: import('fabric').FabricObject): import('./Frame').Frame | null {
    return frameMembership.findOwning(canvas, obj);
  }

  // ── §46 viewport (pan + zoom) ──
  // Live zoom readout reads from canvas.getZoom() via the activeKey bump
  // pattern — wheel/zoom/reset all call bumpActive after mutating the
  // viewport so the % display refreshes.
  const curZoom = $derived.by(() => {
    void activeKey;
    return canvas?.getZoom() ?? 1;
  });
  // Pan-drag state. `panDrag.active` means the mouse is currently held
  // down with the pan modifier (spacebar or middle button). `panDrag.
  // spaceHeld` tracks the spacebar regardless of mouse state, so the
  // cursor can show grab even before mousedown.
  let panDrag = $state({ active: false, spaceHeld: false });

  /**
   * Return the world-space center of the current viewport. New shapes
   * are placed here so they appear in the middle of the user's view
   * regardless of pan/zoom state (instead of at a hardcoded world
   * coordinate that may be off-screen after panning).
   *
   * Converts screen-center `(width/2, height/2)` to world coords by
   * applying the inverse of `canvas.viewportTransform` (`[a,0,0,d,e,f]`
   * where a/d = zoom, e/f = pan). Fabric uses uniform zoom so a === d.
   */
  function getViewCenter(): { x: number; y: number } {
    const vt = canvas!.viewportTransform ?? [1, 0, 0, 1, 0, 0];
    const zoom = vt[0] || 1;
    const x = (canvas!.getWidth() / 2 - vt[4]) / zoom;
    const y = (canvas!.getHeight() / 2 - vt[5]) / zoom;
    return { x, y };
  }

  // Debounce-persist via the existing scheduleSave so rapid wheel
  // events don't fire one save per tick. scheduleSave already debounces
  // internally; we re-serialise on every change and let it coalesce.
  function schedulePersist(): void {
    if (!ready) return;
    persist();
  }

  // Viewport hook: pan + zoom + space-bar/delete keyboard + middle-
  // button pan. All the bookkeeping moved into the hook; we just pass
  // it live getters for the canvas/tool/ready signals and the callbacks
  // it needs to fire after mutations.
  const viewport = createWhiteboardViewport({
    getCanvas: () => canvas,
    getTool: () => tool,
    isReady: () => ready,
    panState: panDrag,
    bumpActive,
    schedulePersist,
    persist: () => persist(),
    deleteSelected: () => deleteSelected(),
    isWrittenNote: () => isWrittenNote,
  });
  const {
    zoomBy,
    resetViewport,
    onCanvasWheel,
    onWindowKeyDown,
    onWindowKeyUp,
    onWindowBlur,
    onCanvasMouseDownForPan,
    onCanvasMouseMoveForPan,
    onCanvasMouseUpForPan,
  } = viewport;

  // ── Frame draw lifecycle ──
  // The mouse-down / move / up handlers + the dashed-preview Rect now
  // live in `useFrameDraw`. The reactive `frameDraw` flag stays here
  // because the toolbar binds to it as a prop; the hook flips it
  // through the `setFrameDraw` callback.
  let frameDraw = $state(false);
  const frameDrawHandle = createFrameDraw({
    getCanvas: () => canvas,
    setFrameDraw: (drawing) => { frameDraw = drawing; },
    setTool: (next) => { tool = next; },
    bumpActive,
    persist: () => persist(),
    rebuildMemberIndex: () => rebuildMemberIndex(),
  });
  function setupFrameDraw(): void { frameDrawHandle.setup(); }
  function teardownFrameDraw(): void { frameDrawHandle.teardown(); }

  // ── Frame rename / note-node open on double-click ──
  function onCanvasDblClick(opt: any): void {
    if (!canvas) return;
    const target: any = opt.target;
    // §59 — double-click a note node opens the referenced note in a tab.
    // Single click only selects (keeps the node draggable/resizable).
    if (isNoteNodeObject(target) && (target as NoteNode).notePath) {
      openTab((target as NoteNode).notePath, { preview: true });
      return;
    }
    // §64 — double-click a connector edits its inline label.
    if (isConnectorObject(target)) {
      connectorLabelId = ensureObjectId(target);
      connectorLabelDefault = (target as Connector).label ?? '';
      connectorLabelOpen = true;
      return;
    }
    if (!isFrameObject(target)) return;
    const frame = target as Frame;
    renameFrameId = frame.frameId;
    renameDefault = frame.name;
    renameOpen = true;
  }

  function onRenameSubmit(value: string): void {
    const id = renameFrameId;
    renameOpen = false;
    renameFrameId = null;
    if (!id || !canvas) return;
    const trimmed = value.trim();
    if (!trimmed) return;
    // Look up the frame by id at submit time — defends against the
    // frame being deleted between dblclick and OK.
    const frame = canvas
      .getObjects()
      .find((o) => isFrameObject(o) && (o as Frame).frameId === id) as Frame | undefined;
    if (!frame) return;
    frame.name = trimmed;
    canvas.requestRenderAll();
    persist();
  }

  function onRenameCancel(): void {
    renameOpen = false;
    renameFrameId = null;
  }

  function onConnectorLabelSubmit(value: string): void {
    const id = connectorLabelId;
    connectorLabelOpen = false;
    connectorLabelId = null;
    if (!id || !canvas) return;
    // Look up by hnId at submit time — defends against deletion between
    // dblclick and OK. An empty value clears the label.
    const conn = canvas
      .getObjects()
      .find((o) => isConnectorObject(o) && (o as any).hnId === id) as Connector | undefined;
    if (!conn) return;
    conn.label = value.trim();
    canvas.requestRenderAll();
    persist();
  }

  function onConnectorLabelCancel(): void {
    connectorLabelOpen = false;
    connectorLabelId = null;
  }

  // ── Group-based grouping (legacy Group button) ──
  function groupSelected(): void {
    if (!canvas) return;
    const sel = canvas.getActiveObjects();
    if (sel.length < 2) return;
    canvas.discardActiveObject();
    canvas.remove(...sel);
    let minL = Infinity, minT = Infinity, maxR = -Infinity, maxB = -Infinity;
    for (const obj of sel) {
      const b = obj.getBoundingRect();
      minL = Math.min(minL, b.left);
      minT = Math.min(minT, b.top);
      maxR = Math.max(maxR, b.left + b.width);
      maxB = Math.max(maxB, b.top + b.height);
    }
    const pad = 12;
    const frame = new Rect({
      left: minL - pad, top: minT - pad,
      width: maxR - minL + pad * 2, height: maxB - minT + pad * 2,
      fill: 'transparent', stroke: '#3b82f6', strokeWidth: 2, strokeDashArray: [6, 4],
      selectable: false, evented: false,
    });
    const g = new Group([frame, ...sel], { subTargetCheck: true });
    canvas.add(g);
    canvas.setActiveObject(g);
    canvas.fire('selection:created', { selected: [g] });
    canvas.requestRenderAll();
    bumpActive();
    persist();
  }

  function ungroupSelected(): void {
    if (!canvas) return;
    const active = canvas.getActiveObject();
    if (!active) return;
    if (isFrameObject(active)) {
      // Delete Frame, keep members
      const frame = active as Frame;
      for (const obj of canvas!.getObjects()) {
        if ((obj as any).frameId === frame.frameId) {
          (obj as any).frameId = null;
        }
      }
      canvas.remove(frame);
      frameMemberIndex.delete(frame.frameId);
      canvas.requestRenderAll();
      bumpActive();
      persist();
      return;
    }
    if (active.type === 'group') {
      const group = active as any;
      const children = group._objects ?? [];
      canvas.remove(group);
      for (const child of children) {
        if (child.type === 'rect' && child.fill === 'transparent' && Array.isArray(child.strokeDashArray)) continue;
        canvas.add(child);
      }
      canvas.requestRenderAll();
      bumpActive();
    }
  }

  // ── Property setters ──
  function setFill(color: string | null): void {
    const o = activeObj; if (!o || !canvas) return;
    o.set('fill', color ?? 'transparent');
    canvas.requestRenderAll();
    canvas.fire('object:modified', { target: o });
  }

  /** §45 — Set the rough.js fill style. Non-solid styles activate the
   *  patched _render path. Lazily seeds the shape so wobble patterns
   *  stay stable across renders. For Groups (e.g. the arrow), the
   *  fill style is set on every child — rough.js renders the children,
   *  not the Group itself. */
  function setFillStyle(style: SketchyFillStyle): void {
    const o = activeObj as any;
    if (!o || !canvas) return;
    forEachRoughTarget(o, (c) => {
      const child = c as any;
      child.fillStyle = style;
      if (style !== 'solid' && typeof child.roughSeed !== 'number') {
        child.roughSeed = randomSeed();
      }
      syncRoughCaching(child);
    });
    // Group itself needs cache disabled so it doesn't blit an empty
    // cache canvas over the rough-rendered children.
    if (isFabricGroup(o)) {
      if (o.objectCaching !== false) { o.objectCaching = false; o.dirty = true; }
    }
    canvas.requestRenderAll();
    canvas.fire('object:modified', { target: o });
  }

  /** §45 — Toggle per-shape sketchy outline. For Groups, toggles every
   *  child plus the Group's cache flag. */
  function toggleSketchy(): void {
    const o = activeObj as any;
    if (!o || !canvas) return;
    // Use the top-level object's current state as the source of truth
    // for the toggle direction; otherwise children with mismatched
    // flags could flip in inconsistent directions.
    const next = !o.sketchy;
    forEachRoughTarget(o, (c) => {
      const child = c as any;
      child.sketchy = next;
      if (next && typeof child.roughSeed !== 'number') {
        child.roughSeed = randomSeed();
      }
      syncRoughCaching(child);
    });
    o.sketchy = next; // also stamp the Group itself so curSketchy reads it
    if (isFabricGroup(o)) {
      if (next && o.objectCaching !== false) { o.objectCaching = false; o.dirty = true; }
    }
    canvas.requestRenderAll();
    canvas.fire('object:modified', { target: o });
  }

  /** Construction-time options for new shapes when globalSketchy is on.
   *  Wrapper that closes over the rune-backed flag — the underlying
   *  pure helper lives in `useSketchyHelpers`. */
  function sketchyOptions() {
    return sketchyOptionsFor(globalSketchy);
  }
  function setOpacity(value: number): void {
    const o = activeObj; if (!o || !canvas) return;
    o.set('opacity', value / 100);
    canvas.requestRenderAll();
    canvas.fire('object:modified', { target: o });
  }
  function setStroke(color: string | null): void {
    const o = activeObj; if (!o || !canvas) return;
    o.set('stroke', color ?? 'transparent');
    canvas.requestRenderAll();
    canvas.fire('object:modified', { target: o });
  }
  function setStrokeWidth(value: number): void {
    const o = activeObj; if (!o || !canvas) return;
    o.set('strokeWidth', value);
    canvas.requestRenderAll();
    canvas.fire('object:modified', { target: o });
  }
  function setDashStyle(val: number[] | null): void {
    const o = activeObj; if (!o || !canvas) return;
    o.set('strokeDashArray', val);
    canvas.requestRenderAll();
    canvas.fire('object:modified', { target: o });
  }
  // Both apply* functions now take their inputs as arguments — the
  // property bar owns its transient gradient/pattern state and only
  // crosses the boundary with the final values.
  function applyGradient(args: { dir: number; stop1: string; stop2: string }): void {
    const o = activeObj; if (!o || !canvas) return;
    const dirs = [{ x1: 0, y1: 0, x2: 1, y2: 0 }, { x1: 0, y1: 0, x2: 0, y2: 1 }, { x1: 0, y1: 0, x2: 1, y2: 1 }, { x1: 1, y1: 0, x2: 0, y2: 1 }];
    const d = dirs[args.dir];
    const grad = new Gradient({ type: 'linear', coords: { x1: d.x1, y1: d.y1, x2: d.x2, y2: d.y2 }, gradientUnits: 'objectBoundingBox' as any, colorStops: [{ offset: 0, color: args.stop1 }, { offset: 1, color: args.stop2 }] });
    o.set('fill', grad);
    canvas.requestRenderAll();
    canvas.fire('object:modified', { target: o });
  }
  async function applyPattern(url: string): Promise<void> {
    const o = activeObj; if (!o || !canvas || !url.trim()) return;
    try {
      const imgEl = document.createElement('img'); imgEl.crossOrigin = 'anonymous';
      await new Promise<void>((res, rej) => { imgEl.onload = () => res(); imgEl.onerror = () => rej(new Error('Image load failed')); imgEl.src = url.trim(); });
      const pat = new Pattern({ source: imgEl, repeat: 'repeat' });
      o.set('fill', pat);
      canvas.requestRenderAll();
      canvas.fire('object:modified', { target: o });
    } catch {}
  }

  function cssVar(name: string, fallback: string): string {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  }
  function themeInk(): string { return cssVar('--color-text-primary', '#374151'); }
  /** §58 — build the writtenNote ruled-line SVG with the resolved theme
   *  color baked into the `fill` attribute. `<rect>` with
   *  `shape-rendering="crispEdges"` and `preserveAspectRatio="none"`
   *  is what gives us guaranteed-uniform 1px horizontal lines no
   *  matter how the tile stretches. Colour gets URL-encoded so the
   *  `#` doesn't break the data URI. */
  function buildWrittenNoteLineBg(): string {
    // Notebook's page has light ruling, like paper.
    const token = isNotebookLayout() ? '--color-border-secondary' : '--color-text-tertiary';
    const color = cssVar(token, '#9ca3af');
    const safeColor = encodeURIComponent(color);
    return `url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 32' preserveAspectRatio='none' shape-rendering='crispEdges'><rect width='1' height='1' fill='${safeColor}'/></svg>")`;
  }
  function serialize(): string {
    if (!canvas) return '';
    // toObject(propsToInclude) — required for §45's sketchy/fillStyle/
    // roughSeed custom fields. frameId rides through fabric's global
    // customProperties list (registered in Frame.ts).
    // §46 — viewport (pan + zoom) lives outside the per-object data;
    // serialise it separately. Older boards without this field fall
    // back to the identity matrix at load time.
    return JSON.stringify({
      kind: 'whiteboard',
      version: 1,
      mode,
      ...(isWrittenNote && paper !== 'lines' ? { paper } : {}),
      fabric: canvas.toObject(HNOTES_CUSTOM_PROPS),
      viewport: canvas.viewportTransform,
    });
  }
  function persist(): void { if (!ready || !canvas) return; scheduleSave(serialize()); }

  function applyTool(next: Tool): void {
    if (tool === 'frame' && next !== 'frame') { teardownFrameDraw(); frameDraw = false; }
    if (tool === 'connector' && next !== 'connector') unfreezeSelectionForConnector();
    tool = next;
    if (!canvas) return;
    if (next === 'connector') freezeSelectionForConnector();
    // Note-card header links must not swallow connector-drag clicks.
    noteOverlay?.setInteractive(next !== 'connector');
    canvas.isDrawingMode = next === 'pen';
    canvas.selection = next === 'select';
    // §49 — eraser uses Fabric's per-object hit-testing instead of free
    // drawing or selection. The cursor doubles as the feedback that the
    // tool is armed; the deletion happens in the mouse:down/move
    // listeners installed alongside the other event wiring below.
    // §53 — lasso shares the cursor treatment but uses its own polygon
    // capture instead of per-object hit-testing.
    if (next === 'eraser') {
      canvas.defaultCursor = ERASER_CURSOR;
      canvas.hoverCursor = ERASER_CURSOR;
    } else if (next === 'lasso') {
      canvas.defaultCursor = 'crosshair';
      canvas.hoverCursor = 'crosshair';
      lassoing = false;
      lassoPoints = [];
    } else if (next === 'connector') {
      // §64 — drag from one object to another to link them. The gesture is
      // handled in the mouse:down/up listeners; here we just arm the cursor.
      canvas.defaultCursor = 'crosshair';
      canvas.hoverCursor = 'crosshair';
      connectorFromId = null;
    } else {
      canvas.defaultCursor = 'default';
      canvas.hoverCursor = 'move';
    }
    if (next === 'pen') {
      const brush = new FreehandBrush(canvas);
      brush.setPenType(penType);
      brush.setStrokeOverrides(penAdvancedCurrent);
      brush.width = penWidth;
      brush.color = penColor || themeInk();
      canvas.freeDrawingBrush = brush;
      canvas.freeDrawingCursor = buildPenCursor(penWidth, brush.color);
      return;
    }
    if (next === 'rect') {
      const c = getViewCenter();
      const r = new Rect({ left: c.x - 80, top: c.y - 50, width: 160, height: 100, fill: 'rgba(99,102,241,0.25)', stroke: '#6366f1', strokeWidth: 2, ...sketchyOptions() });
      (r as any).frameId = null; canvas.add(r); canvas.setActiveObject(r); canvas.fire('selection:created', { selected: [r] }); bumpActive(); tool = 'select'; canvas.selection = true;
    } else if (next === 'ellipse') {
      const c = getViewCenter();
      const e = new Ellipse({ left: c.x - 80, top: c.y - 55, rx: 80, ry: 55, fill: 'rgba(16,185,129,0.25)', stroke: '#10b981', strokeWidth: 2, ...sketchyOptions() });
      (e as any).frameId = null; canvas.add(e); canvas.setActiveObject(e); canvas.fire('selection:created', { selected: [e] }); bumpActive(); tool = 'select'; canvas.selection = true;
    } else if (next === 'diamond') {
      const c = getViewCenter();
      const d = new Polygon([{ x: 0, y: -50 }, { x: 50, y: 0 }, { x: 0, y: 50 }, { x: -50, y: 0 }], { left: c.x, top: c.y, fill: 'rgba(139,92,246,0.25)', stroke: '#8b5cf6', strokeWidth: 2, ...sketchyOptions() });
      (d as any).frameId = null; canvas.add(d); canvas.setActiveObject(d); canvas.fire('selection:created', { selected: [d] }); bumpActive(); tool = 'select'; canvas.selection = true;
    } else if (next === 'line') {
      const c = getViewCenter();
      const l = new Line([c.x - 80, c.y, c.x + 80, c.y], { stroke: '#6366f1', strokeWidth: 3, ...sketchyOptions() });
      (l as any).frameId = null; canvas.add(l); canvas.setActiveObject(l); canvas.fire('selection:created', { selected: [l] }); bumpActive(); tool = 'select'; canvas.selection = true;
    } else if (next === 'text') {
      const c = getViewCenter();
      const t = new IText('Text', { left: c.x, top: c.y, fontSize: 22, fill: themeInk() });
      (t as any).frameId = null; canvas.add(t); canvas.setActiveObject(t); canvas.fire('selection:created', { selected: [t] }); bumpActive(); tool = 'select'; canvas.selection = true;
    } else if (next === 'frame') {
      setupFrameDraw();
    }
  }

  // §49 — pen-pointer tool override (§51 refined). When a stylus
  // pointerdown lands on the canvas, we temporarily flip the active
  // tool to 'eraser' for the duration of that stroke iff the stylus
  // reports eraser-end (Wacom button 5 / `buttons & 32`) or barrel
  // button (`button === 2` / `buttons & 2`). The default stylus tip
  // respects whatever tool the user picked — including Select, so the
  // pen can be used to grab and move objects without auto-engaging
  // pen mode. Earlier Phase 2 also force-engaged pen from Select, but
  // that turned out to make Select unusable with the stylus.
  //
  // `preStrokeTool` holds the value we'll restore on pointerup; null
  // means no override is active. The listener runs in capture phase on
  // wrapEl so it fires before Fabric's pointerdown handler on
  // upperCanvasEl and the swap is visible by the time Fabric dispatches.
  let preStrokeTool: Tool | null = null;
  function onWrapPointerDown(e: PointerEvent): void {
    if (e.pointerType !== 'pen') return;
    const isEraserEnd = (e.buttons & 32) !== 0 || e.button === 5;
    const isBarrel = (e.buttons & 2) !== 0 || e.button === 2;
    if ((isEraserEnd || isBarrel) && tool !== 'eraser') {
      preStrokeTool = tool;
      applyTool('eraser');
    }
  }
  function onWindowPointerUpRestore(e: PointerEvent): void {
    if (e.pointerType !== 'pen') return;
    if (preStrokeTool === null) return;
    const restore = preStrokeTool;
    preStrokeTool = null;
    applyTool(restore);
  }

  // §50 — keyboard shortcuts. Single-key bindings only; anything
  // requiring a modifier is left to the browser / OS so we don't shadow
  // Cmd+Z, Cmd+S, etc. Skipped while the user is typing in an input or
  // contenteditable so 'p' inside a sticky-note text edit doesn't
  // hijack to "pen tool".
  function onWindowKeyDownForShortcuts(e: KeyboardEvent): void {
    if (wrapEl?.closest('[inert]')) return; // under another page of the Notebook
    const tgt = e.target as HTMLElement | null;
    if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.isContentEditable)) {
      return;
    }
    // §52 — undo / redo. Ctrl+Z (Win/Linux) or Cmd+Z (Mac) for undo,
    // Ctrl+Shift+Z / Cmd+Shift+Z or Ctrl+Y for redo. Handled before
    // the "no modifier" guard below since these are modifier-only
    // shortcuts.
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) {
        void undo();
        e.preventDefault();
        return;
      }
      if ((k === 'z' && e.shiftKey) || k === 'y') {
        void redo();
        e.preventDefault();
        return;
      }
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // Digits 1..5 pick the corresponding pen type and auto-engage the
    // pen tool, so hitting "3" while in select mode lands you in
    // Marker without needing a separate tool tap.
    const digit = e.key.charCodeAt(0) - 49; // '1' → 0, '2' → 1, ...
    if (digit >= 0 && digit < PEN_TYPES.length && e.key.length === 1) {
      if (tool !== 'pen') applyTool('pen');
      setPenType(PEN_TYPES[digit]);
      e.preventDefault();
      return;
    }
    switch (e.key) {
      case 'p':
      case 'P':
        applyTool('pen');
        e.preventDefault();
        return;
      case 'e':
      case 'E':
        applyTool('eraser');
        e.preventDefault();
        return;
      case 's':
      case 'S':
        applyTool('select');
        e.preventDefault();
        return;
      case 'l':
      case 'L':
        applyTool('lasso');
        e.preventDefault();
        return;
      case 'c':
      case 'C':
        // The color popup lives inside the pen-tool property bar, so
        // engage the pen tool first if we aren't already there — that
        // way the popup actually has somewhere to anchor.
        if (tool !== 'pen') applyTool('pen');
        colorPopupOpen = !colorPopupOpen;
        e.preventDefault();
        return;
      case 'i':
      case 'I':
        addImage();
        e.preventDefault();
        return;
      case '[':
        stepPenSize(-1);
        e.preventDefault();
        return;
      case ']':
        stepPenSize(1);
        e.preventDefault();
        return;
    }
  }

  /** Step the active pen-type's width to the next preset chip. If the
   *  current width matches a chip exactly we move by index; otherwise
   *  we snap to the nearest chip in the chosen direction so the slider's
   *  custom values still feel responsive to [ / ]. */
  function stepPenSize(dir: -1 | 1): void {
    const sizes = PEN_PRESETS[penType].sizes;
    const chips = SIZE_PRESETS.map((s) => sizes[s]);
    const idx = chips.indexOf(penWidth);
    let next: number;
    if (idx >= 0) {
      const ni = Math.max(0, Math.min(chips.length - 1, idx + dir));
      next = chips[ni];
    } else if (dir < 0) {
      const smaller = chips.filter((w) => w < penWidth);
      next = smaller.length ? smaller[smaller.length - 1] : chips[0];
    } else {
      const larger = chips.find((w) => w > penWidth);
      next = larger ?? chips[chips.length - 1];
    }
    setPenWidth(next);
  }

  // §49 — eraser tool state + handlers. `erasing` is the drag latch:
  // mouse-down arms it, mouse-up disarms. Each pointer position while
  // armed hit-tests and removes the topmost target (unless it's a
  // frame). Frames are skipped here because dragging across a frame
  // shouldn't delete an entire workspace section — explicit Ungroup
  // / Delete buttons own that destructive path.
  let erasing = false;

  // §53 — lasso state + handlers. Captures a free-form polygon in
  // scene-plane coords; mouse:up tests every object's world-space
  // center against the polygon and builds an ActiveSelection from the
  // matches. The dashed preview is drawn on contextTop each move so
  // the user can see the loop closing as they draw it.
  let lassoing = false;
  let lassoPoints: Point2D[] = [];
  function drawLassoPreview(): void {
    if (!canvas) return;
    const ctx = canvas.contextTop;
    canvas.clearContext(ctx);
    if (lassoPoints.length < 2) return;
    const vt = canvas.viewportTransform;
    ctx.save();
    ctx.transform(vt[0], vt[1], vt[2], vt[3], vt[4], vt[5]);
    ctx.strokeStyle = themeInk();
    ctx.lineWidth = 1 / vt[0]; // keep visually 1px regardless of zoom
    ctx.setLineDash([6 / vt[0], 4 / vt[0]]);
    ctx.beginPath();
    ctx.moveTo(lassoPoints[0].x, lassoPoints[0].y);
    for (let i = 1; i < lassoPoints.length; i++) {
      ctx.lineTo(lassoPoints[i].x, lassoPoints[i].y);
    }
    // Hint at the closing edge so the user knows the lasso will close.
    ctx.lineTo(lassoPoints[0].x, lassoPoints[0].y);
    ctx.stroke();
    ctx.restore();
  }
  function finishLasso(): void {
    if (!canvas) return;
    canvas.clearContext(canvas.contextTop);
    if (lassoPoints.length < 3) {
      lassoPoints = [];
      return;
    }
    // Map every object on the canvas (except frames-as-frames are
    // skipped because lasso-around-everything happens routinely; users
    // can still grab a frame by clicking its border with Select) and
    // hit-test the lasso polygon against each center point.
    const candidates = canvas
      .getObjects()
      .filter((o) => !isFrameObject(o))
      .map((o) => {
        const c = o.getCenterPoint();
        return { id: '', center: { x: c.x, y: c.y }, ref: o };
      });
    const matches = selectByLasso(candidates, lassoPoints).map((m) => m.ref);
    lassoPoints = [];
    canvas.discardActiveObject();
    if (matches.length === 0) {
      canvas.requestRenderAll();
      return;
    }
    if (matches.length === 1) {
      canvas.setActiveObject(matches[0]);
    } else {
      const sel = new ActiveSelection(matches, { canvas });
      canvas.setActiveObject(sel);
    }
    // Drop back to Select so the user can immediately manipulate the
    // selection — the lasso has done its job.
    applyTool('select');
    canvas.requestRenderAll();
    bumpActive();
  }
  // The Fabric event types for mouse:down/move don't expose a stable
  // `pointer` field on their narrowed TS shape; we read it loosely
  // since Fabric attaches the scene-plane point at runtime.
  function onCanvasMouseDownForLasso(opt: any): void {
    if (tool !== 'lasso') return;
    const p = opt?.pointer ?? opt?.scenePoint;
    if (!p) return;
    lassoing = true;
    lassoPoints = [{ x: p.x, y: p.y }];
    drawLassoPreview();
  }
  function onCanvasMouseMoveForLasso(opt: any): void {
    if (tool !== 'lasso' || !lassoing) return;
    const p = opt?.pointer ?? opt?.scenePoint;
    if (!p) return;
    const last = lassoPoints[lassoPoints.length - 1];
    if (last && last.x === p.x && last.y === p.y) return;
    lassoPoints.push({ x: p.x, y: p.y });
    drawLassoPreview();
  }
  function onCanvasMouseUpForLasso(): void {
    if (tool !== 'lasso' || !lassoing) return;
    lassoing = false;
    finishLasso();
  }

  function eraseHit(opt: { target?: unknown }): void {
    if (!canvas) return;
    const t = opt.target as { type?: string } | undefined;
    if (!t) return;
    if (isFrameObject(t as any)) return;
    canvas.remove(t as any);
    bumpActive();
  }
  function onCanvasMouseDownForErase(opt: { target?: unknown; e?: Event }): void {
    if (tool !== 'eraser') return;
    erasing = true;
    eraseHit(opt);
  }
  function onCanvasMouseMoveForErase(opt: { target?: unknown }): void {
    if (tool !== 'eraser' || !erasing) return;
    eraseHit(opt);
  }
  function onCanvasMouseUpForErase(): void {
    erasing = false;
  }

  function deleteSelected(): void {
    if (!canvas) return;
    const sel = canvas.getActiveObjects();
    if (sel.length === 0) return;
    for (const obj of sel) {
      if (isFrameObject(obj)) {
        const fid = (obj as Frame).frameId;
        for (const o of canvas!.getObjects()) {
          if ((o as any).frameId === fid) (o as any).frameId = null;
        }
        frameMemberIndex.delete(fid);
      }
    }
    canvas.remove(...sel);
    canvas.discardActiveObject();
    canvas.requestRenderAll();
    bumpActive();
  }

  function fitCanvasToWrap(): void {
    if (!canvas || !wrapEl) return;
    canvas.setDimensions({ width: wrapEl.clientWidth, height: wrapEl.clientHeight });
    canvas.requestRenderAll();
  }
  let wrapWatcher: ResizeObserver | null = null;
  function handleResize(): void { fitCanvasToWrap(); }

  onMount(() => {
    let disposed = false;

    // §44 + §45 prefs hydration. The hook handles the legacy-key
    // migration; we only have to thread the result into our rune state.
    const stored = loadWhiteboardPrefs();
    if (stored.globalSketchy !== undefined) globalSketchy = stored.globalSketchy;
    if (stored.penType !== undefined) penType = stored.penType;
    // Per-type widths first; fall back to the legacy `width` field so a
    // single saved width seeds the active pen's slot for §44 → §48
    // migrations.
    if (stored.penWidths) {
      penWidths = { ...penWidths, ...stored.penWidths };
    } else if (stored.width !== undefined) {
      penWidths = { ...penWidths, [penType]: stored.width };
    }
    // §54 — same migration shape for colors. Legacy single `color`
    // field seeds the active pen's slot; new `penColors` fully
    // populates whichever slots were saved.
    if (stored.penColors) {
      penColors = { ...penColors, ...stored.penColors };
    } else if (stored.color !== undefined) {
      penColors = { ...penColors, [penType]: stored.color };
    }
    // §55 — advanced overrides. Missing entries fall back to empty,
    // which means "use the preset as-is".
    if (stored.penAdvanced) {
      penAdvanced = { ...penAdvanced, ...stored.penAdvanced };
    }

    (async () => {
      await loadFile(path);
      if (disposed) return;
      // §47 — Fabric canvas is transparent; the wrap div paints the
      // theme background color + dot pattern (matches diagram visuals).
      // §49 — `enablePointerEvents: true` makes Fabric register
      // `pointerdown`/move/up instead of `mousedown`/move/up on the
      // upper canvas. The brush sees the real PointerEvent — without
      // this, `ev.e` is a MouseEvent and `pressure`/`tiltX`/`pointerType`
      // are all undefined, which silently kills Wacom pressure support.
      canvas = new Canvas(canvasEl, {
        backgroundColor: 'transparent',
        preserveObjectStacking: true,
        selection: true,
        enablePointerEvents: true,
      });
      // §45 — RoughCanvas bound to the same lower-canvas. Stashed on the
      // fabric canvas so the prototype-level _render patch can reach it.
      roughCanvas = new RoughCanvas(canvasEl);
      (canvas as unknown as { __roughCanvas: RoughCanvas }).__roughCanvas = roughCanvas;
      fitCanvasToWrap();
      const data = getCurrentData() as
        | { fabric?: object; viewport?: number[]; mode?: string; paper?: string }
        | null;
      // §58/§59 — pick up the saved mode first so subsequent setup
      // (viewport restore, toolbar gating, bg swap) sees the right
      // value. The on-disk value is `'handwritten'` (or legacy
      // `'notebook'` from the §58 prototype window — both map to the
      // same restricted layout). Anything else falls back to the
      // prop default.
      const savedMode = data?.mode;
      paper = PAPERS.find((p) => p === data?.paper) ?? 'lines';
      if (savedMode === 'handwritten' || savedMode === 'notebook') {
        mode = 'handwritten';
      } else if (savedMode === 'standard') {
        mode = 'standard';
      }
      if (data?.fabric) {
        try {
          await canvas.loadFromJSON(data.fabric);
          // §45F — migrate legacy §42 hatch fields + ensure cache-disable
          // for any sketchy/non-solid shapes saved before that fix landed.
          migrateLegacyHatchFields(canvas);
          // §64 — connectors persist only endpoint ids; derive their geometry
          // from the loaded endpoints. Unresolved ones (missing endpoint) hide.
          for (const o of canvas.getObjects()) {
            if (isConnectorObject(o)) (o as Connector).updateGeometry(canvas);
          }
          // §46D — restore viewport (pan + zoom). Boards saved before
          // §46 lack this field; fall through to identity.
          if (Array.isArray(data.viewport) && data.viewport.length === 6) {
            canvas.setViewportTransform(data.viewport as any);
            // §58 — writtenNote mode locks zoom at 1; if the saved
            // viewport had a different zoom it gets clamped here.
            if (isWrittenNote) {
              const vt = canvas.viewportTransform;
              canvas.setViewportTransform([1, 0, 0, 1, 0, vt[5]] as any);
            }
          }
          // §47 — older boards persisted Fabric's `backgroundColor` as
          // the resolved theme surface (opaque white in light mode).
          // loadFromJSON restores that, which would paint over the wrap
          // div's dotted CSS background. Force it back to transparent
          // post-load so the dots show through on legacy boards too.
          canvas.backgroundColor = 'transparent';
          canvas.requestRenderAll();
          // §62 — rebuild image URLs from their portable `assetPath` (and
          // recover it on legacy boards) so images resolve against this
          // machine/workspace, not the host the board was last saved on.
          await reresolveImageAssets();
        } catch {}
      }
      rebuildMemberIndex();
      nextFrameName(canvas); // seed counter
      ready = true;
      // §52 — seed the undo baseline after initial hydration; this is
      // the bottom of the stack the user can undo back to.
      history.initialize(serialize());
      refreshHistoryState();

      // §59 P2 — mount the note-node HTML overlay into fabric's wrapper
      // element so it shares the canvas coordinate origin, ABOVE the upper
      // (interactive) canvas. This is required for the card header to act as a
      // real link: the upper canvas captures pointer events, so an overlay
      // beneath it never receives header clicks. The container is
      // pointer-events:none and the card body is too, so drag/select fall
      // through to the canvas; only the header opts back in. It self-syncs on
      // every after:render (pan/zoom/move/resize).
      const overlayContainer = document.createElement('div');
      overlayContainer.className = 'wb-note-overlay';
      const wrapperEl = (canvas as any).wrapperEl as HTMLElement | undefined;
      (wrapperEl ?? wrapEl)?.appendChild(overlayContainer);
      noteOverlay = createNoteNodeOverlay({
        canvas,
        container: overlayContainer,
        getRoot: () => getWorkspaceRoot() || undefined,
        onOpen: (path) => openTab(path, { preview: true }),
      });
      noteOverlay.setInteractive(tool !== 'connector');
      noteOverlay.sync();

      canvas.on('object:added', () => { persist(); snapshot(); });
      canvas.on('object:modified', (e: any) => {
        persist();
        snapshot();
        const obj = e.target;
        if (!obj || !ready) return;
        if (!isFrameObject(obj)) {
          // 43C: single object modified — recompute its own membership.
          // The frame keeps whatever size the user drew or manually
          // resized to; moving members doesn't reshape it.
          const owner = findOwningFrame(obj);
          (obj as any).frameId = owner ? owner.frameId : null;
          rebuildMemberIndex();
        } else {
          // Frame was modified (resize/scale/move): re-check every
          // current member against the new frame bounds, so shrinking a
          // frame past a member unlinks it — matching the drag-out
          // semantics. For a pure move (no scale) this is a no-op
          // because members were translated with the frame in lockstep
          // and their relative containment didn't change.
          const frame = obj as Frame;
          const oldMembers = frameMemberIndex.get(frame.frameId);
          if (oldMembers && oldMembers.size > 0) {
            for (const member of Array.from(oldMembers)) {
              const owner = findOwningFrame(member);
              (member as any).frameId = owner ? owner.frameId : null;
            }
            rebuildMemberIndex();
          }
        }
        bumpActive();
      });
      canvas.on('object:removed', (e: any) => {
        // §64 — delete-cascade: removing an object removes its connectors.
        // Connectors themselves are skipped (guard prevents recursion).
        const obj = e?.target;
        if (canvas && obj?.hnId && !isConnectorObject(obj)) {
          const orphans = canvas
            .getObjects()
            .filter((o) => isConnectorObject(o) && ((o as Connector).fromId === obj.hnId || (o as Connector).toId === obj.hnId));
          if (orphans.length) canvas.remove(...orphans);
        }
        rebuildMemberIndex();
        persist();
        snapshot();
      });
      canvas.on('path:created', persist);

      // Frame drag propagation. Arm the stash on mouse:down, translate
      // members on each object:moving, disarm on mouse:up. Anchoring on
      // mouse:down (rather than the first object:moving event) ensures
      // the gesture lifecycle is deterministic — clicks that fabric
      // accompanies with a stray object:moving event no longer
      // accumulate stale-delta drift into the member positions.
      canvas.on('mouse:down', (e: any) => {
        const t = e.target;
        if (!t || !isFrameObject(t)) return;
        const f = t as Frame;
        frameDragStash.set(f.frameId, {
          lastLeft: f.left!,
          lastTop: f.top!,
          moving: true,
        });
      });

      canvas.on('object:moving', (e: any) => {
        const obj = e.target;
        if (!obj || !isFrameObject(obj) || !ready) return;
        const frame = obj as Frame;
        const stash = frameDragStash.get(frame.frameId);
        // No mouse:down arming → this object:moving event wasn't started
        // by a real drag. Refuse to translate members.
        if (!stash || !stash.moving) return;
        const members = frameMemberIndex.get(frame.frameId);
        if (!members || members.size === 0) {
          stash.lastLeft = frame.left!;
          stash.lastTop = frame.top!;
          return;
        }
        const dx = frame.left! - stash.lastLeft;
        const dy = frame.top! - stash.lastTop;
        if (dx === 0 && dy === 0) return;
        stash.lastLeft = frame.left!;
        stash.lastTop = frame.top!;
        for (const m of members) {
          m.set({ left: (m.left ?? 0) + dx, top: (m.top ?? 0) + dy });
          m.setCoords();
        }
      });

      canvas.on('mouse:up', () => {
        for (const [, stash] of frameDragStash) stash.moving = false;
      });

      canvas.on('selection:created', bumpActive);
      canvas.on('selection:updated', bumpActive);
      canvas.on('selection:cleared', bumpActive);

      canvas.on('mouse:dblclick', onCanvasDblClick);

      // §64 — connector tool: grab a source object on mouse:down and, on
      // mouse:up over another object, link them. Objects are non-selectable in
      // this mode (see freezeSelectionForConnector), so the mouse:up target is
      // the object under the pointer, not a dragged source.
      canvas.on('mouse:down', (e: any) => {
        if (tool !== 'connector' || !canvas) return;
        const t = connectableAtPointer(e);
        connectorFromId = t ? ensureObjectId(t) : null;
      });
      canvas.on('mouse:up', (e: any) => {
        if (tool !== 'connector' || !canvas) return;
        const fromId = connectorFromId;
        connectorFromId = null;
        if (!fromId) return;
        const t = connectableAtPointer(e);
        if (!t || ensureObjectId(t) === fromId) return;
        const conn = new Connector({ fromId, toId: ensureObjectId(t) });
        (conn as any).frameId = null;
        ensureObjectId(conn); // its own id, so its label edit can find it
        canvas.add(conn);
        canvas.sendObjectToBack(conn);
        conn.updateGeometry(canvas);
        canvas.requestRenderAll();
        persist();
      });

      // §64 — keep connectors glued to their endpoints as those move/resize.
      canvas.on('object:moving', (e: any) => rerouteConnectorsFor(e.target));
      canvas.on('object:scaling', (e: any) => rerouteConnectorsFor(e.target));

      // §46A — mouse wheel: zoom by default (anchored on the cursor),
      // pan horizontally with Shift, pan both axes for two-finger
      // trackpad scroll. Browsers map trackpad pinch to Ctrl+wheel —
      // treat that as zoom too.
      canvas.on('mouse:wheel', onCanvasWheel);

      // §46B — pan via spacebar or middle-click drag. These run alongside
      // (not instead of) other mouse handlers; the pan guard checks
      // panDrag.spaceHeld / e.button before doing anything.
      canvas.on('mouse:down', onCanvasMouseDownForPan);
      canvas.on('mouse:move', onCanvasMouseMoveForPan);
      canvas.on('mouse:up', onCanvasMouseUpForPan);

      // §49 — eraser tool. Object-level delete: hit-test the target
      // under the pointer on mouse down + every mouse move while a
      // button is held. Frames stay (use the Delete button or the
      // Ungroup tool to remove them) so the user can erase scribbles
      // without nuking the frame they live in.
      canvas.on('mouse:down', onCanvasMouseDownForErase);
      canvas.on('mouse:move', onCanvasMouseMoveForErase);
      canvas.on('mouse:up', onCanvasMouseUpForErase);

      // §53 — lasso tool. Free-form polygon capture; mouse:up closes
      // the loop, hit-tests object centers, and constructs an
      // ActiveSelection from the matches. See finishLasso for the
      // detailed semantics.
      canvas.on('mouse:down', onCanvasMouseDownForLasso);
      canvas.on('mouse:move', onCanvasMouseMoveForLasso);
      canvas.on('mouse:up', onCanvasMouseUpForLasso);

      // Re-project the dot pattern after every render — cheap (just
      // assigns three numbers) and catches every pan/zoom path
      // (mouse wheel, spacebar drag, setViewportTransform, etc).
      canvas.on('after:render', syncBgFromViewport);
      syncBgFromViewport();

      // Not the window: the canvas also gets more or less room from what is
      // beside it.
      wrapWatcher = new ResizeObserver(handleResize);
      wrapWatcher.observe(wrapEl);
      window.addEventListener('keydown', onWindowKeyDown);
      window.addEventListener('keyup', onWindowKeyUp);
      window.addEventListener('blur', onWindowBlur);
      // §50 — single-key tool / pen-type / size shortcuts.
      window.addEventListener('keydown', onWindowKeyDownForShortcuts);

      // §49 — stylus pointer routing. Capture phase on wrapEl so we
      // run before Fabric's own pointerdown handler on upperCanvasEl
      // and the tool swap is already in place when Fabric dispatches
      // to its brush. The restore listener lives on window so it
      // catches release events that happen after the pointer leaves
      // the canvas area.
      wrapEl.addEventListener('pointerdown', onWrapPointerDown, true);
      window.addEventListener('pointerup', onWindowPointerUpRestore);
      window.addEventListener('pointercancel', onWindowPointerUpRestore);
    })();
    return () => { disposed = true; };
  });

  $effect(() => {
    void getShownTheme();
    // The wrap div re-reads its theme tokens automatically; we only need
    // to nudge Fabric to repaint so any token-dependent object colors
    // (e.g. ink ones resolved at draw time) refresh.
    if (canvas && ready) canvas.requestRenderAll();
    // §58 — the writtenNote SVG bg has its colour baked in (currentColor
    // doesn't inherit into data-URI SVGs), so rebuild it on every
    // theme change. Also covers the initial mount before any
    // theme-switch event fires.
    writtenNoteLineBg = buildWrittenNoteLineBg();
  });

  // Pan/zoom-track the dotted background so the dots feel anchored to
  // the world plane (the same way xyflow's `<Background />` does in
  // the diagram). Subscribed alongside the other canvas listeners and
  // torn down when the component unmounts.
  //
  // Octave step on the world-space gap: at very low zoom a fixed
  // gap would collapse into solid gray (2px tiles, ~2px dots). We
  // double the gap until each tile is at least MIN_SCREEN_GAP px
  // wide, so the dots remain visually distinct at any zoom level.
  function syncBgFromViewport(): void {
    if (!canvas) return;
    const vt = canvas.viewportTransform;
    // §58 — writtenNote mode skips zoom math (zoom is locked at 1) and
    // skips horizontal pan-tracking (no horizontal scroll). Lines just
    // ride the vertical pan offset.
    if (isWrittenNote) {
      bgX = 0;
      // §58 — round to integer device px so the ruled-line pattern
      // stays pixel-aligned. Without this, fractional pan deltas put
      // some tiles at e.g. y=100.4 and others at y=132.4; browsers
      // anti-alias the 1px gradient stop across two device pixels for
      // the fractional positions, making every ~Nth line appear
      // thicker than its neighbours.
      bgY = Math.round(vt[5]);
      bgSize = paper === 'dots' ? BG_GAP : NOTEBOOK_LINE_GAP;
      return;
    }
    const zoom = vt[0];
    const MIN_SCREEN_GAP = 12;
    let gapWorld = BG_GAP;
    while (gapWorld * zoom < MIN_SCREEN_GAP) gapWorld *= 2;
    bgSize = gapWorld * zoom;
    bgX = vt[4];
    bgY = vt[5];
  }

  // §44/§45/§48/§54/§55 — persist prefs whenever any of them change.
  // `width` and `color` mirror the active pen-type's current values so
  // a build that hasn't learned about per-type slots still finds usable
  // single values.
  $effect(() => {
    saveWhiteboardPrefs({
      width: penWidth,
      color: penColor,
      globalSketchy,
      penType,
      penWidths,
      penColors,
      penAdvanced,
    });
  });

  // §48 — push live pen settings to the brush while pen is active so
  // the next stroke picks up changes without requiring a tool re-pick.
  // Includes swapping pen type, which re-reads the per-type preset
  // inside FreehandBrush on the next stroke.
  // §49 — also refresh the free-drawing cursor so its diameter and
  // color track the active pen.
  $effect(() => {
    if (!canvas || tool !== 'pen') return;
    const brush = canvas.freeDrawingBrush;
    if (!brush || !(brush instanceof FreehandBrush)) return;
    brush.setPenType(penType);
    brush.setStrokeOverrides(penAdvancedCurrent);
    brush.width = penWidth;
    brush.color = penColor || themeInk();
    canvas.freeDrawingCursor = buildPenCursor(penWidth, penColor || themeInk());
  });

  onDestroy(() => {
    wrapWatcher?.disconnect();
    window.removeEventListener('keydown', onWindowKeyDown);
    window.removeEventListener('keyup', onWindowKeyUp);
    window.removeEventListener('blur', onWindowBlur);
    window.removeEventListener('keydown', onWindowKeyDownForShortcuts);
    window.removeEventListener('pointerup', onWindowPointerUpRestore);
    window.removeEventListener('pointercancel', onWindowPointerUpRestore);
    wrapEl?.removeEventListener('pointerdown', onWrapPointerDown, true);
    teardownFrameDraw();
    void flushSave();
    noteOverlay?.destroy();
    noteOverlay = null;
    canvas?.dispose();
    canvas = null;
    clearFile();
  });

  // §59 P2 — when a note is saved anywhere (§60 revision bump), re-fetch the
  // note-node previews so an edit elsewhere is reflected on the board.
  $effect(() => {
    void getNotesRevision();
    noteOverlay?.refreshAll();
  });
</script>

<div class="wb-root">
  {#if loading}
    <div class="wb-message">Loading whiteboard…</div>
  {:else if error}
    <div class="wb-message wb-error">{error}</div>
  {/if}
  <div class="wb-body" class:wb-body--ink={isWrittenNote} class:wb-hidden={loading || !!error}>
    <WhiteboardToolbar
      {tool}
      {frameDraw}
      bind:globalSketchy
      {curZoom}
      zoomStep={ZOOM_STEP}
      {saving}
      {dirty}
      {mode}
      {paper}
      {setPaper}
      {applyTool}
      {groupSelected}
      {ungroupSelected}
      {deleteSelected}
      {addImage}
      {addNote}
      {zoomBy}
      {resetViewport}
      {canUndo}
      {canRedo}
      undo={() => { void undo(); }}
      redo={() => { void redo(); }}
    />

    <WhiteboardPropertyBar
      {tool}
      {penType}
      {penWidth}
      {penColor}
      {penColorByType}
      {setPenType}
      {setPenWidth}
      {setPenColor}
      palette={PALETTE}
      bind:colorPopupOpen
      advanced={penAdvancedCurrent}
      setAdvanced={setPenAdvanced}
      bind:advancedPopupOpen
    />

    <div
      class="wb-canvas-wrap"
      class:wb-canvas-wrap--writtenNote={isWrittenNote && paper === 'lines'}
      class:wb-canvas-wrap--plain={isWrittenNote && paper === 'plain'}
      bind:this={wrapEl}
      style:--wb-bg-x="{bgX}px"
      style:--wb-bg-y="{bgY}px"
      style:--wb-bg-size="{bgSize}px"
      style:--wb-writtenNote-line-bg={writtenNoteLineBg}
    >
      <canvas bind:this={canvasEl}></canvas>
      <WhiteboardFloatingPropertyBar
        {canvas}
        {activeObj}
        activeShown={!!activeObj && !isMultiSelect}
        isConnector={isConnectorSel}
        palette={PALETTE}
        dashOptions={DASH_OPTIONS}
        {curFill}
        {curFillStyle}
        {curSketchy}
        {curStroke}
        {curOpacity}
        {curStrokeWidth}
        {setFill}
        {setStroke}
        {setStrokeWidth}
        {setOpacity}
        {setDashStyle}
        {setFillStyle}
        {toggleSketchy}
        onApplyGradient={applyGradient}
        onApplyPattern={applyPattern}
      />
    </div>
  </div>
</div>

<PromptModal
  isOpen={renameOpen}
  title="Rename frame"
  message="New name for this frame:"
  defaultValue={renameDefault}
  placeholder="Frame name"
  onSubmit={onRenameSubmit}
  onCancel={onRenameCancel}
/>

<PromptModal
  isOpen={connectorLabelOpen}
  title="Connector label"
  message="Label for this connector (leave blank to clear):"
  defaultValue={connectorLabelDefault}
  placeholder="e.g. depends on"
  onSubmit={onConnectorLabelSubmit}
  onCancel={onConnectorLabelCancel}
/>

<AssetPickerModal
  isOpen={imagePickerOpen}
  onClose={() => { imagePickerOpen = false; }}
  title="Add image"
  description="Upload a new image or pick one from the workspace to drop onto the whiteboard."
  workspaceRoot={getWorkspaceRoot()}
  defaultTab="upload"
  showPathInput={false}
  showCaption={false}
  showPreviewStatus={false}
  previewObjectFit="contain"
  submitLabel="Add"
  showRemove={false}
  autoUploadSubmit={false}
  onSubmit={(path) => { void insertImageFromAsset(path); }}
/>

{#if notePickerOpen}
  <NotePickerModal
    onPick={(path) => insertNoteNode(path)}
    onCancel={() => { notePickerOpen = false; }}
  />
{/if}

<style>
  /* The toolbar + property bar moved into their own subcomponents,
     each carrying its own scoped CSS. What remains here is the outer
     shell (root, body, message, hidden) and the canvas-wrap that hosts
     the fabric <canvas>. */
  .wb-root { display: flex; flex-direction: column; height: 100%; width: 100%; }
  .wb-message { padding: 24px; text-align: center; color: var(--color-text-secondary); }
  .wb-error { color: var(--color-danger); }
  .wb-body { display: flex; flex-direction: column; flex: 1; min-height: 0; }
  .wb-hidden { display: none; }
  .wb-canvas-wrap {
    flex: 1;
    min-height: 0;
    overflow: hidden;
    position: relative;
    background-color: var(--color-surface-primary);
    /* Almanac §8 `.wbcanvas` — drafting dot-grid at 22px spacing.
       The dot color uses a mid-tone text token so it reads in every
       theme; the slight color → transparent step gives the dot a soft
       antialiased edge. */
    background-image: radial-gradient(circle at center, var(--color-text-tertiary) 1.2px, transparent 1.6px);
    background-position: var(--wb-bg-x, 0) var(--wb-bg-y, 0);
    background-size: var(--wb-bg-size, 22px) var(--wb-bg-size, 22px);
    background-repeat: repeat;
  }
  /* §58/Almanac §8 — writtenNote mode: ruled paper.
     Two stacked layers:
       1. vertical red margin line at x=62px (Almanac spec)
       2. horizontal ruled lines via an SVG data URI at 38px spacing
          (Almanac spec). `<rect>` with `shape-rendering="crispEdges"`
          gives guaranteed uniform 1px lines. The SVG ships
          `fill="currentColor"` so we theme it via the `color` property
          without hardcoding a hex inline. */
  .wb-canvas-wrap--writtenNote {
    background-image:
      linear-gradient(
        to right,
        transparent 0,
        transparent 62px,
        var(--wb-margin, var(--color-interactive)) 62px,
        var(--wb-margin, var(--color-interactive)) 63px,
        transparent 63px
      ),
      var(--wb-writtenNote-line-bg);
    background-position: 0 0, 0 var(--wb-bg-y, 0);
    background-size: 100% 100%, 100% var(--wb-bg-size, 38px);
    background-repeat: no-repeat, repeat-y;
  }

  .wb-canvas-wrap--plain {
    background-image: none;
  }

  /* §59 P2 — note-node HTML overlay. The container is mounted above fabric's
     interactive canvas so the header can act as a link (the upper canvas would
     otherwise swallow the click); each card div is synced to a node's screen
     rect in JS. The container + body are pointer-events:none so drag/select
     fall through to the canvas — only the header opts back in. The whole card
     lives in one DOM layer — the NoteNode object is transparent — so there's no
     z-order split between canvas chrome and an HTML body.

     Crispness: the card is sized in screen px and its font-size is scaled by
     the on-screen scale; everything inside is em-based, so text re-renders
     sharply at any zoom (no magnified bitmap from a CSS transform scale).
     Styles are :global because the divs are created imperatively. */
  :global(.wb-note-overlay) {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
  }
  :global(.wb-note-card) {
    position: absolute;
    top: 0;
    left: 0;
    transform-origin: top left;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    border: 1px solid var(--color-border-strong);
    border-radius: 0.6em;
    font-family: var(--font-sans);
    line-height: 1.45;
  }
  /* The header is the card's link — the only interactive part (the body stays
     pointer-events:none so the node keeps its canvas drag/select behavior). */
  :global(.wb-note-header) {
    flex: 0 0 auto;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 0.4em;
    height: 2.25em;
    padding: 0 0.7em;
    font-weight: 600;
    font-size: 1.05em;
    background: var(--color-surface-secondary);
    border-bottom: 1px solid var(--color-border-primary);
    color: var(--color-interactive);
    pointer-events: auto;
    cursor: pointer;
  }
  :global(.wb-note-header:hover) {
    background: var(--color-surface-hover);
  }
  :global(.wb-note-header:hover .wb-note-title) {
    text-decoration: underline;
  }
  /* Suppressed while the connector tool is active so header clicks don't
     swallow connector-drag gestures. */
  :global(.wb-note-overlay--noninteractive .wb-note-header) {
    pointer-events: none;
    cursor: default;
  }
  :global(.wb-note-title) {
    flex: 1 1 auto;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  :global(.wb-note-open) {
    flex: 0 0 auto;
    opacity: 0.65;
    font-size: 0.95em;
  }
  :global(.wb-note-content) {
    flex: 1 1 auto;
    overflow: hidden;
    padding: 0.55em 0.75em;
    /* Clamp fade so a long note fades out at the bottom of the card. */
    -webkit-mask-image: linear-gradient(to bottom, #000 72%, transparent 100%);
    mask-image: linear-gradient(to bottom, #000 72%, transparent 100%);
  }
  :global(.wb-note-card--missing .wb-note-content) {
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--color-text-tertiary);
    font-style: italic;
    -webkit-mask-image: none;
    mask-image: none;
  }

  /* Self-contained, em-based markdown styles for the card body (kept separate
     from the heavy .prose rules, which use fixed px/rem and wouldn't scale). */
  :global(.wb-note-md > :first-child) { margin-top: 0; }
  :global(.wb-note-md > :last-child) { margin-bottom: 0; }
  :global(.wb-note-md p) { margin: 0.35em 0; }
  :global(.wb-note-md h1),
  :global(.wb-note-md h2),
  :global(.wb-note-md h3),
  :global(.wb-note-md h4),
  :global(.wb-note-md h5),
  :global(.wb-note-md h6) {
    margin: 0.5em 0 0.25em;
    font-weight: 700;
    line-height: 1.25;
  }
  :global(.wb-note-md h1) { font-size: 1.35em; }
  :global(.wb-note-md h2) { font-size: 1.2em; }
  :global(.wb-note-md h3) { font-size: 1.08em; }
  :global(.wb-note-md h4),
  :global(.wb-note-md h5),
  :global(.wb-note-md h6) { font-size: 1em; }
  :global(.wb-note-md ul),
  :global(.wb-note-md ol) { margin: 0.35em 0; padding-left: 1.3em; }
  :global(.wb-note-md li) { margin: 0.12em 0; }
  :global(.wb-note-md strong) { font-weight: 700; }
  :global(.wb-note-md em) { font-style: italic; }
  :global(.wb-note-md a) { color: var(--color-interactive); text-decoration: underline; }
  :global(.wb-note-md code) {
    font-family: var(--font-mono);
    font-size: 0.9em;
    background: var(--color-surface-secondary);
    padding: 0.05em 0.3em;
    border-radius: 0.25em;
  }
  :global(.wb-note-md pre) {
    margin: 0.4em 0;
    padding: 0.5em 0.6em;
    background: var(--color-surface-secondary);
    border-radius: 0.35em;
    overflow: hidden;
  }
  :global(.wb-note-md pre code) { background: none; padding: 0; }
  :global(.wb-note-md blockquote) {
    margin: 0.4em 0;
    padding-left: 0.7em;
    border-left: 0.2em solid var(--color-border-strong);
    color: var(--color-text-secondary);
  }
  :global(.wb-note-md hr) {
    margin: 0.5em 0;
    border: none;
    border-top: 1px solid var(--color-border-primary);
  }
  :global(.wb-note-md img) { max-width: 100%; height: auto; }
  :global(.wb-note-md table) { border-collapse: collapse; font-size: 0.95em; }
  :global(.wb-note-md th),
  :global(.wb-note-md td) { border: 1px solid var(--color-border-primary); padding: 0.15em 0.4em; }
</style>
