/**
 * siyuanTree.ts — SiYuan .sy JSON content tree → Markdown renderer.
 *
 * Converts a SiYuan note's JSON content tree (the `Children` array from a
 * `.sy` file) into a Markdown string suitable for hnotes.
 *
 * Design decisions:
 * - `NodeAttributeView` → `[[db-name]]` wikilink (links to converted .hnotesdb)
 * - `NodeBlockQueryEmbed` / `NodeWidget` → silently dropped
 * - `NodeSuperBlock` → unwrapped (children rendered without container)
 * - `block-ref` TextMark → `[[resolved-title]]` wikilink, or plain text if unresolved
 * - `NodeBr` → `<br>` (preserved as HTML in markdown)
 * - Fenced code blocks → triple-backtick fences with optional language
 * - Lists: Typ 0=unordered, 1=ordered, 3=task list
 * - Tables → markdown pipe tables
 * - Headings → `#` / `##` / `###` / `####`
 * - Properties.icon → decoded emoji string
 * - Properties.title-img → banner image path extracted and rewritten
 */

export interface SiyuanNode {
  ID?: string;
  Type?: string;
  Data?: string;
  Properties?: Record<string, string>;
  Children?: SiyuanNode[];
  HeadingLevel?: number;
  ListData?: SiyuanListData;
  TaskListItemChecked?: boolean;
  AttributeViewID?: string;
  AttributeViewType?: string;
  IsFencedCodeBlock?: boolean;
  CodeBlockFenceChar?: number;
  TextMarkType?: string;
  TextMarkTextContent?: string;
  TextMarkAHref?: string;
  TextMarkBlockRefID?: string;
  TextMarkBlockRefSubtype?: string;
  TableAligns?: number[];
}

export interface SiyuanListData {
  Typ?: number;
  Tight?: boolean;
  BulletChar?: number;
  Padding?: number;
  Checked?: boolean;
  Marker?: string;
  Num?: number;
}

/** A map from SiYuan block IDs to their human-readable titles. */
export type BlockRefMap = Map<string, string>;

/** A map from SiYuan AttributeView IDs to their names (for database wikilinks). */
export type AvRefMap = Map<string, string>;

/** Result of converting a .sy note to markdown. */
export interface ConvertedNote {
  /** The note's human-readable title. */
  title: string;
  /** Converted markdown content (with optional YAML frontmatter). */
  markdown: string;
  /** True if this note has child notes (a matching subdirectory exists). */
  hasChildren: boolean;
  /** The SiYuan ID of the note. */
  id: string;
}

/** Result of extracting properties for frontmatter. */
interface ExtractedProperties {
  frontmatter: Record<string, unknown>;
  hasFrontmatter: boolean;
}

/**
 * Convert a SiYuan .sy JSON document to markdown.
 *
 * @param syObject  Parsed JSON of the .sy file (must have Children and Properties)
 * @param blockRefs  Map of SiYuan block IDs → titles (for resolving block-ref links)
 * @param avRefs     Map of AttributeView IDs → names (for database wikilinks)
 * @param hasChildren  Whether this note has child notes (determines if it becomes a folder)
 * @returns ConvertedNote with title, markdown, id, and hasChildren flag
 */
export function convertSiyuanNote(
  syObject: Record<string, unknown>,
  blockRefs: BlockRefMap = new Map(),
  avRefs: AvRefMap = new Map(),
  hasChildren: boolean = false,
): ConvertedNote {
  const children = (syObject.Children ?? []) as SiyuanNode[];
  const properties = (syObject.Properties ?? {}) as Record<string, string>;
  const id = (syObject.ID ?? properties.id ?? '') as string;
  const title = properties.title ?? 'Untitled';

  const { frontmatter, hasFrontmatter } = extractProperties(properties);
  const body = renderChildren(children, blockRefs, avRefs);
  const markdown = hasFrontmatter
    ? formatFrontmatter(frontmatter) + '\n\n' + body
    : body;

  return { title, markdown: markdown.trimEnd() + '\n', hasChildren, id };
}

/**
 * Build a block-ref map from all .sy files in the export.
 * Scans all documents for their ID and title.
 *
 * @param syObjects  Array of parsed .sy JSON objects
 * @returns Map of ID → title
 */
export function buildBlockRefMap(syObjects: Record<string, unknown>[]): BlockRefMap {
  const map = new Map<string, string>();
  for (const obj of syObjects) {
    const props = (obj.Properties ?? {}) as Record<string, string>;
    const id = (obj.ID ?? props.id ?? '') as string;
    const title = props.title ?? '';
    if (id && title) {
      map.set(id, title);
    }
  }
  return map;
}

/**
 * Build an AttributeView reference map from storage/av/*.json objects.
 *
 * @param avObjects  Array of parsed AV JSON objects (each must have id and name)
 * @returns Map of AV ID → name
 */
export function buildAvRefMap(avObjects: Record<string, unknown>[]): AvRefMap {
  const map = new Map<string, string>();
  for (const obj of avObjects) {
    const id = (obj.id ?? '') as string;
    const name = (obj.name ?? '') as string;
    if (id) {
      map.set(id, name || id);
    }
  }
  return map;
}

function extractProperties(
  properties: Record<string, string>,
): ExtractedProperties {
  const frontmatter: Record<string, unknown> = {};
  let hasFrontmatter = false;

  if (properties.icon) {
    frontmatter.icon = decodeEmoji(properties.icon);
    hasFrontmatter = true;
  }

  if (properties['title-img']) {
    const bannerPath = extractBannerPath(properties['title-img']);
    if (bannerPath) {
      frontmatter.banner = rewriteAssetPath(bannerPath);
      hasFrontmatter = true;
    }
  }

  return { frontmatter, hasFrontmatter };
}

function formatFrontmatter(frontmatter: Record<string, unknown>): string {
  const lines: string[] = ['---'];
  for (const [key, value] of Object.entries(frontmatter)) {
    if (typeof value === 'string') {
      lines.push(`${key}: ${value}`);
    } else {
      lines.push(`${key}: ${JSON.stringify(value)}`);
    }
  }
  lines.push('---');
  return lines.join('\n');
}

function renderChildren(
  children: SiyuanNode[],
  blockRefs: BlockRefMap,
  avRefs: AvRefMap,
): string {
  const parts: string[] = [];
  for (const child of children) {
    const rendered = renderNode(child, blockRefs, avRefs);
    if (rendered !== null) {
      parts.push(rendered);
    }
  }
  return parts.join('\n\n');
}

function renderNode(
  node: SiyuanNode,
  blockRefs: BlockRefMap,
  avRefs: AvRefMap,
): string | null {
  const type = node.Type ?? 'NodeParagraph';

  switch (type) {
    case 'NodeDocument':
      return renderChildren(node.Children ?? [], blockRefs, avRefs);

    case 'NodeParagraph': {
      const text = renderInlineChildren(node.Children ?? [], blockRefs);
      return text || '';
    }

    case 'NodeHeading': {
      const level = node.HeadingLevel ?? 1;
      const prefix = '#'.repeat(level);
      const text = renderInlineChildren(node.Children ?? [], blockRefs);
      const content = text.replace(/^#{1,6}\s+/, '');
      return `${prefix} ${content}`;
    }

    case 'NodeList':
      return renderList(node, blockRefs, avRefs);

    case 'NodeAttributeView': {
      const avId = node.AttributeViewID ?? '';
      const name = avRefs.get(avId) || avId;
      return `[[${sanitizeDbName(name)}]]`;
    }

    case 'NodeBlockQueryEmbed':
    case 'NodeWidget':
    case 'NodeSuperBlockOpenMarker':
    case 'NodeSuperBlockLayoutMarker':
    case 'NodeSuperBlockCloseMarker':
    case 'NodeHeadingC8hMarker':
    case 'NodeOpenBrace':
    case 'NodeCloseBrace':
    case 'NodeBlockQueryEmbedScript':
      return null;

    case 'NodeThematicBreak':
      return '---';

    case 'NodeSuperBlock':
      return renderChildren(node.Children ?? [], blockRefs, avRefs);

    case 'NodeCodeBlock':
      return renderCodeBlock(node);

    case 'NodeTable':
      return renderTable(node, blockRefs);

    case 'NodeBr':
      return '<br>';

    default:
      return null;
  }
}

function renderInlineChildren(
  children: SiyuanNode[],
  blockRefs: BlockRefMap,
): string {
  const parts: string[] = [];
  for (const child of children) {
    parts.push(renderInline(child, blockRefs));
  }
  return parts.join('');
}

function renderInline(node: SiyuanNode, blockRefs: BlockRefMap): string {
  const type = node.Type ?? '';

  switch (type) {
    case 'NodeText':
      return node.Data ?? '';

    case 'NodeTextMark': {
      const markType = node.TextMarkType ?? '';
      const content = node.TextMarkTextContent ?? '';

      if (markType === 'a') {
        const href = node.TextMarkAHref ?? '';
        if (href && content) {
          return `[${content}](${href})`;
        }
        return content;
      }

      if (markType === 'block-ref') {
        const refId = node.TextMarkBlockRefID ?? '';
        const resolvedTitle = refId ? blockRefs.get(refId) : null;
        if (resolvedTitle) {
          return `[[${resolvedTitle}]]`;
        }
        return content;
      }

      if (markType === 'strong') return `**${content}**`;
      if (markType === 'em') return `*${content}*`;
      if (markType === 'code') return `\`${content}\``;
      if (markType === 's') return `~~${content}~~`;
      if (markType === 'mark') return `==${content}==`;
      if (markType === 'tag') return content;

      return content;
    }

    case 'NodeSoftBreak':
      return '\n';

    case 'NodeTaskListItemMarker':
      return node.TaskListItemChecked ? '[x] ' : '[ ] ';

    case 'NodeBr':
      return '<br>';

    case 'NodeHeadingC8hMarker':
    case 'NodeCodeBlockFenceOpenMarker':
    case 'NodeCodeBlockFenceCloseMarker':
    case 'NodeCodeBlockFenceInfoMarker':
    case 'NodeTableHead':
    case 'NodeTableRow':
    case 'NodeTableCell':
      return '';

    default:
      return '';
  }
}

function renderList(node: SiyuanNode, blockRefs: BlockRefMap, avRefs: AvRefMap): string {
  const listData = node.ListData ?? (node.Properties?.listData as SiyuanListData | undefined);
  const typ = listData?.Typ ?? 0;
  const isTask = typ === 3;
  const isOrdered = typ === 1;

  const items: string[] = [];
  let itemIndex = 1;

  for (const child of node.Children ?? []) {
    if (child.Type === 'NodeListItem') {
      const rendered = renderListItem(child, blockRefs, avRefs, isTask, isOrdered, itemIndex);
      items.push(rendered);
      if (isOrdered) itemIndex++;
    }
  }

  return items.join('\n');
}

function renderListItem(
  node: SiyuanNode,
  blockRefs: BlockRefMap,
  avRefs: AvRefMap,
  isTask: boolean,
  isOrdered: boolean,
  index: number,
): string {
  let prefix: string;
  if (isTask) {
    const isChecked = getTaskChecked(node);
    prefix = `- [${isChecked ? 'x' : ' '}] `;
  } else if (isOrdered) {
    prefix = `${index}. `;
  } else {
    prefix = '- ';
  }

  const inlineParts: string[] = [];
  const blockParts: string[] = [];

  for (const child of node.Children ?? []) {
    const childType = child.Type ?? '';
    if (childType === 'NodeTaskListItemMarker') {
      continue;
    }
    if (childType === 'NodeParagraph') {
      inlineParts.push(renderInlineChildren(child.Children ?? [], blockRefs));
    } else if (childType === 'NodeList') {
      blockParts.push(renderList(child, blockRefs, avRefs));
    } else if (childType === 'NodeAttributeView') {
      const avId = child.AttributeViewID ?? '';
      const name = avRefs.get(avId) || avId;
      inlineParts.push(`[[${sanitizeDbName(name)}]]`);
    } else {
      const rendered = renderNode(child, blockRefs, avRefs);
      if (rendered !== null) {
        blockParts.push(rendered);
      }
    }
  }

  const content = inlineParts.join(' ');
  let result = `${prefix}${content}`;

  for (const block of blockParts) {
    const indented = block
      .split('\n')
      .map((line) => (line.trim() ? `  ${line}` : ''))
      .join('\n');
    result += '\n' + indented;
  }

  return result;
}

function renderCodeBlock(node: SiyuanNode): string {
  const children = node.Children ?? [];
  let language = '';
  let code = '';

  for (const child of children) {
    const type = child.Type ?? '';
    if (type === 'NodeCodeBlockFenceInfoMarker') {
      language = child.Data ?? '';
    }
    if (type === 'NodeCodeBlockCode') {
      code = child.Data ?? '';
    }
  }

  if (!code && children.length === 1 && children[0].Type === 'NodeCodeBlockCode') {
    code = children[0].Data ?? '';
  }

  return `\`\`\`${language}\n${code}\n\`\`\``;
}

function renderTable(node: SiyuanNode, blockRefs: BlockRefMap): string {
  const rows: string[][] = [];
  const aligns: number[] = [];

  if (node.TableAligns && Array.isArray(node.TableAligns)) {
    for (const a of node.TableAligns) aligns.push(typeof a === 'number' ? a : 0);
  }

  for (const child of node.Children ?? []) {
    const type = child.Type ?? '';
    if (type === 'NodeTableHead') {
      for (const rowChild of child.Children ?? []) {
        if (rowChild.Type === 'NodeTableRow') {
          const cells = renderTableRowCells(rowChild, blockRefs);
          rows.push(cells);
        }
      }
    } else if (type === 'NodeTableRow') {
      const cells = renderTableRowCells(child, blockRefs);
      rows.push(cells);
    }
  }

  if (rows.length === 0) return '';

  const headerRow = rows[0];
  const bodyRows = rows.slice(1);

  const headerLine = `| ${headerRow.join(' | ')} |`;
  const separatorLine = `| ${headerRow.map((_, i) => {
    const align = aligns[i] ?? 0;
    if (align === 1) return ':---:';
    if (align === 2) return '---:';
    return '---';
  }).join(' | ')} |`;

  const bodyLines = bodyRows.map((row) => `| ${row.join(' | ')} |`);

  return [headerLine, separatorLine, ...bodyLines].join('\n');
}

function renderTableRowCells(node: SiyuanNode, blockRefs: BlockRefMap): string[] {
  const cells: string[] = [];
  for (const child of node.Children ?? []) {
    if (child.Type === 'NodeTableCell') {
      const text = renderInlineChildren(child.Children ?? [], blockRefs);
      cells.push(text.trim());
    }
  }
  return cells;
}

function getTaskChecked(node: SiyuanNode): boolean {
  if (node.TaskListItemChecked !== undefined) return node.TaskListItemChecked;
  if (node.Properties?.TaskListItemChecked !== undefined) return !!node.Properties.TaskListItemChecked;
  for (const child of node.Children ?? []) {
    if (child.Type === 'NodeTaskListItemMarker' && child.TaskListItemChecked !== undefined) {
      return child.TaskListItemChecked;
    }
  }
  return false;
}

function extractBannerPath(titleImg: string): string | null {
  const match = titleImg.match(/url\(["']?(.*?)["']?\)/);
  return match ? match[1] : null;
}

function rewriteAssetPath(path: string): string {
  const filename = path.replace(/^assets\//, '');
  const cleanName = filename.replace(/-[a-f0-9]{6,}\./, '.');
  return `.assets/images/${cleanName}`;
}

function decodeEmoji(hexCode: string): string {
  const parts = hexCode.split('-');
  const codePoints = parts.map((p) => {
    const code = parseInt(p, 16);
    if (p.startsWith('FE0F') || p === 'fe0f') return 0xfe0f;
    return code;
  }).filter((code) => code > 0);

  return String.fromCodePoint(...codePoints);
}

function sanitizeDbName(name: string): string {
  return name
    .replace(/[<>:"/\\|?*]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}