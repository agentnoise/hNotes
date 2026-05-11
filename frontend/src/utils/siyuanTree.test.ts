import { describe, it, expect } from 'vitest';
import {
  convertSiyuanNote,
  buildBlockRefMap,
  buildAvRefMap,
  type SiyuanNode,
  type BlockRefMap,
  type AvRefMap,
} from './siyuanTree';

function makeSyNote(
  title: string,
  children: SiyuanNode[],
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    ID: `test-${title}`,
    Spec: '1',
    Type: 'NodeDocument',
    Properties: {
      id: `test-${title}`,
      title,
      type: 'doc',
      updated: '20260101120000',
    },
    Children: children,
    ...extra,
  };
}

function textNode(text: string): SiyuanNode {
  return { Type: 'NodeText', Data: text };
}

function paragraphNode(children: SiyuanNode[]): SiyuanNode {
  return { Type: 'NodeParagraph', Children: children };
}

function headingNode(level: number, children: SiyuanNode[]): SiyuanNode {
  return { Type: 'NodeHeading', HeadingLevel: level, Children: children };
}

function linkNode(text: string, href: string): SiyuanNode {
  return {
    Type: 'NodeTextMark',
    TextMarkType: 'a',
    TextMarkTextContent: text,
    TextMarkAHref: href,
  };
}

function blockRefNode(text: string, refId: string): SiyuanNode {
  return {
    Type: 'NodeTextMark',
    TextMarkType: 'block-ref',
    TextMarkTextContent: text,
    TextMarkBlockRefID: refId,
  };
}

function boldNode(text: string): SiyuanNode {
  return {
    Type: 'NodeTextMark',
    TextMarkType: 'strong',
    TextMarkTextContent: text,
  };
}

function italicNode(text: string): SiyuanNode {
  return {
    Type: 'NodeTextMark',
    TextMarkType: 'em',
    TextMarkTextContent: text,
  };
}

function strikethroughNode(text: string): SiyuanNode {
  return {
    Type: 'NodeTextMark',
    TextMarkType: 's',
    TextMarkTextContent: text,
  };
}

function codeInlineNode(text: string): SiyuanNode {
  return {
    Type: 'NodeTextMark',
    TextMarkType: 'code',
    TextMarkTextContent: text,
  };
}

function highlightNode(text: string): SiyuanNode {
  return {
    Type: 'NodeTextMark',
    TextMarkType: 'mark',
    TextMarkTextContent: text,
  };
}

function taskListNode(
  items: { checked: boolean; text: string }[],
): SiyuanNode {
  const listItems = items.map((item) => ({
    Type: 'NodeListItem',
    Children: [
      {
        Type: 'NodeTaskListItemMarker',
        Data: item.checked ? '[x]' : '[ ]',
        TaskListItemChecked: item.checked,
      },
      paragraphNode([textNode(item.text)]),
    ],
  }));

  return {
    Type: 'NodeList',
    ListData: { Typ: 3, Tight: true },
    Children: listItems,
  };
}

function unorderedListNode(items: string[]): SiyuanNode {
  const listItems = items.map((item) => ({
    Type: 'NodeListItem',
    Children: [paragraphNode([textNode(item)])],
  }));

  return {
    Type: 'NodeList',
    ListData: { Typ: 0, Tight: true },
    Children: listItems,
  };
}

function orderedListNode(items: string[]): SiyuanNode {
  const listItems = items.map((item) => ({
    Type: 'NodeListItem',
    Children: [paragraphNode([textNode(item)])],
  }));

  return {
    Type: 'NodeList',
    ListData: { Typ: 1, Tight: true },
    Children: listItems,
  };
}

function attributeViewNode(avId: string, avType: string): SiyuanNode {
  return {
    Type: 'NodeAttributeView',
    AttributeViewID: avId,
    AttributeViewType: avType,
  };
}

function codeBlockNode(code: string, language?: string): SiyuanNode {
  const children: SiyuanNode[] = [];
  if (language !== undefined) {
    children.push(
      { Type: 'NodeCodeBlockFenceOpenMarker', Data: '```' },
      { Type: 'NodeCodeBlockFenceInfoMarker', Data: language },
      { Type: 'NodeCodeBlockCode', Data: code },
      { Type: 'NodeCodeBlockFenceCloseMarker', Data: '```' },
    );
  } else {
    children.push({ Type: 'NodeCodeBlockCode', Data: code });
  }
  return {
    Type: 'NodeCodeBlock',
    IsFencedCodeBlock: !!language,
    Children: children,
  };
}

describe('siyuanTree', () => {
  const emptyBlockRefs: BlockRefMap = new Map();
  const emptyAvRefs: AvRefMap = new Map();

  describe('convertSiyuanNote', () => {
    it('converts a simple paragraph', () => {
      const note = makeSyNote('Hello', [paragraphNode([textNode('Hello world')])]);
      const result = convertSiyuanNote(note);
      expect(result.title).toBe('Hello');
      expect(result.markdown).toBe('Hello world\n');
    });

    it('converts multiple paragraphs separated by blank lines', () => {
      const note = makeSyNote('Multi', [
        paragraphNode([textNode('First paragraph')]),
        paragraphNode([textNode('Second paragraph')]),
      ]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).toBe('First paragraph\n\nSecond paragraph\n');
    });

    it('preserves hasChildren flag', () => {
      const note = makeSyNote('Parent', [paragraphNode([textNode('Content')])]);
      const result = convertSiyuanNote(note, emptyBlockRefs, emptyAvRefs, true);
      expect(result.hasChildren).toBe(true);
    });
  });

  describe('headings', () => {
    it('converts h1', () => {
      const note = makeSyNote('Doc', [headingNode(1, [textNode('Title')])]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).toContain('# Title');
    });

    it('converts h2', () => {
      const note = makeSyNote('Doc', [headingNode(2, [textNode('Section')])]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).toContain('## Section');
    });

    it('converts h3 and h4', () => {
      const note = makeSyNote('Doc', [
        headingNode(3, [textNode('Sub')]),
        headingNode(4, [textNode('Deep')]),
      ]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).toContain('### Sub');
      expect(result.markdown).toContain('#### Deep');
    });

    it('strips NodeHeadingC8hMarker prefix from heading text', () => {
      const note = makeSyNote('Doc', [
        headingNode(2, [
          { Type: 'NodeHeadingC8hMarker', Data: '## ' },
          textNode('Goals'),
        ]),
      ]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).toContain('## Goals');
    });
  });

  describe('inline formatting', () => {
    it('converts links', () => {
      const note = makeSyNote('Link', [
        paragraphNode([linkNode('Click', 'https://example.com')]),
      ]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).toContain('[Click](https://example.com)');
    });

    it('converts bold text', () => {
      const note = makeSyNote('Bold', [paragraphNode([boldNode('strong')])]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).toContain('**strong**');
    });

    it('converts italic text', () => {
      const note = makeSyNote('Italic', [paragraphNode([italicNode('emphasis')])]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).toContain('*emphasis*');
    });

    it('converts strikethrough', () => {
      const note = makeSyNote('Strike', [paragraphNode([strikethroughNode('deleted')])]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).toContain('~~deleted~~');
    });

    it('converts inline code', () => {
      const note = makeSyNote('Code', [paragraphNode([codeInlineNode('var x')])]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).toContain('`var x`');
    });

    it('converts highlight (mark)', () => {
      const note = makeSyNote('Mark', [paragraphNode([highlightNode('important')])]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).toContain('==important==');
    });

    it('handles mixed inline formatting in one paragraph', () => {
      const note = makeSyNote('Mixed', [
        paragraphNode([
          textNode('Hello '),
          boldNode('world'),
          textNode(' and '),
          italicNode('more'),
        ]),
      ]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).toContain('Hello **world** and *more*');
    });
  });

  describe('block references', () => {
    it('resolves block-ref to wikilink', () => {
      const blockRefs = new Map([['20250721105843-eplce7w', 'Portal Lamp']]);
      const note = makeSyNote('Ref', [
        paragraphNode([blockRefNode('portal lamp', '20250721105843-eplce7w')]),
      ]);
      const result = convertSiyuanNote(note, blockRefs);
      expect(result.markdown).toContain('[[Portal Lamp]]');
    });

    it('falls back to text content for unknown IDs', () => {
      const note = makeSyNote('Ref', [
        paragraphNode([blockRefNode('some text', 'nonexistent-id')]),
      ]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).toContain('some text');
      expect(result.markdown).not.toContain('[[');
    });
  });

  describe('lists', () => {
    it('converts unordered list', () => {
      const note = makeSyNote('List', [unorderedListNode(['Item 1', 'Item 2'])]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).toContain('- Item 1\n- Item 2');
    });

    it('converts ordered list', () => {
      const note = makeSyNote('Ordered', [orderedListNode(['First', 'Second', 'Third'])]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).toContain('1. First\n2. Second\n3. Third');
    });

    it('converts task list with checked and unchecked items', () => {
      const note = makeSyNote('Tasks', [
        taskListNode([
          { checked: true, text: 'Done task' },
          { checked: false, text: 'Pending task' },
        ]),
      ]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).toContain('- [x] Done task');
      expect(result.markdown).toContain('- [ ] Pending task');
    });

    it('converts nested list', () => {
      const note = makeSyNote('Nested', [
        {
          Type: 'NodeList',
          ListData: { Typ: 0, Tight: true },
          Children: [
            {
              Type: 'NodeListItem',
              Children: [
                paragraphNode([textNode('Outer')]),
                unorderedListNode(['Inner 1', 'Inner 2']),
              ],
            },
          ],
        } as SiyuanNode,
      ]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).toContain('- Outer');
      expect(result.markdown).toContain('  - Inner 1');
    });
  });

  describe('code blocks', () => {
    it('converts unfenced code block', () => {
      const note = makeSyNote('Code', [codeBlockNode('print("hello")\n')]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).toContain('```\nprint("hello")\n\n```');
    });

    it('converts fenced code block with language', () => {
      const note = makeSyNote('Code', [codeBlockNode('console.log("hi")\n', 'js')]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).toContain('```js\nconsole.log("hi")\n\n```');
    });
  });

  describe('tables', () => {
    it('converts simple table', () => {
      const note = makeSyNote('Table', [
        {
          Type: 'NodeTable',
          TableAligns: [0, 0],
          Children: [
            {
              Type: 'NodeTableHead',
              Children: [
                {
                  Type: 'NodeTableRow',
                  Children: [
                    { Type: 'NodeTableCell', Children: [textNode('Name')] },
                    { Type: 'NodeTableCell', Children: [textNode('Value')] },
                  ],
                },
              ],
            },
            {
              Type: 'NodeTableRow',
              Children: [
                { Type: 'NodeTableCell', Children: [textNode('Width')] },
                { Type: 'NodeTableCell', Children: [textNode('400')] },
              ],
            },
          ],
        } as SiyuanNode,
      ]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).toContain('| Name | Value |');
      expect(result.markdown).toContain('| --- | --- |');
      expect(result.markdown).toContain('| Width | 400 |');
    });
  });

  describe('NodeAttributeView', () => {
    it('creates wikilink from AV with known name', () => {
      const avRefs = new Map([['av-123', 'Task Tracker']]);
      const note = makeSyNote('DbNote', [attributeViewNode('av-123', 'table')]);
      const result = convertSiyuanNote(note, emptyBlockRefs, avRefs);
      expect(result.markdown).toContain('[[Task Tracker]]');
    });

    it('uses AV ID when name not found', () => {
      const note = makeSyNote('DbNote', [attributeViewNode('av-unknown', 'kanban')]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).toContain('[[av-unknown]]');
    });
  });

  describe('dropped nodes', () => {
    it('drops NodeBlockQueryEmbed silently', () => {
      const note = makeSyNote('Query', [
        { Type: 'NodeBlockQueryEmbed', Children: [] } as SiyuanNode,
        paragraphNode([textNode('After')]),
      ]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).not.toContain('Query');
      expect(result.markdown).toContain('After');
    });

    it('drops NodeWidget (whiteboard) silently', () => {
      const note = makeSyNote('WB', [
        { Type: 'NodeWidget', Data: '<iframe>' } as SiyuanNode,
        paragraphNode([textNode('Text')]),
      ]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).toContain('Text');
      expect(result.markdown).not.toContain('iframe');
    });

    it('drops NodeSuperBlock wrappers and renders children', () => {
      const note = makeSyNote('Super', [
        {
          Type: 'NodeSuperBlock',
          Children: [
            { Type: 'NodeSuperBlockOpenMarker' } as SiyuanNode,
            { Type: 'NodeSuperBlockLayoutMarker', Data: 'row' } as SiyuanNode,
            headingNode(2, [textNode('Inside')]),
            { Type: 'NodeSuperBlockCloseMarker' } as SiyuanNode,
          ],
        } as SiyuanNode,
      ]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).toContain('## Inside');
      expect(result.markdown).not.toContain('SuperBlock');
    });

    it('drops heading markers', () => {
      const note = makeSyNote('Markers', [
        { Type: 'NodeHeadingC8hMarker', Data: '## ' } as SiyuanNode,
        { Type: 'NodeOpenBrace' } as SiyuanNode,
        { Type: 'NodeCloseBrace' } as SiyuanNode,
      ]);
      const result = convertSiyuanNote(note);
      expect(result.markdown.trim()).toBe('');
    });
  });

  describe('thematic break', () => {
    it('converts to ---', () => {
      const note = makeSyNote('Break', [
        paragraphNode([textNode('Before')]),
        { Type: 'NodeThematicBreak' } as SiyuanNode,
        paragraphNode([textNode('After')]),
      ]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).toContain('---');
    });
  });

  describe('line breaks', () => {
    it('converts NodeBr to <br>', () => {
      const note = makeSyNote('Breaks', [
        paragraphNode([textNode('Line 1'), { Type: 'NodeBr', Data: 'br' } as SiyuanNode, textNode('Line 2')]),
      ]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).toContain('Line 1<br>Line 2');
    });

    it('converts NodeSoftBreak to newline', () => {
      const note = makeSyNote('Soft', [
        paragraphNode([textNode('Line 1'), { Type: 'NodeSoftBreak' } as SiyuanNode, textNode('Line 2')]),
      ]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).toContain('Line 1\nLine 2');
    });
  });

  describe('frontmatter', () => {
    it('extracts icon as decoded emoji', () => {
      const note = makeSyNote('Icon', [paragraphNode([textNode('Content')])], {
        Properties: {
          id: 'test-Icon',
          title: 'Icon',
          type: 'doc',
          updated: '20260101120000',
          icon: '1f6e0-fe0f',
        },
      });
      const result = convertSiyuanNote(note);
      expect(result.markdown).toContain('icon: 🛠');
      expect(result.markdown).toContain('---');
    });

    it('extracts title-img as banner with rewritten path', () => {
      const note = makeSyNote('Banner', [paragraphNode([textNode('Content')])], {
        Properties: {
          id: 'test-Banner',
          title: 'Banner',
          type: 'doc',
          updated: '20260101120000',
          'title-img': 'background-image:url("assets/photo-abc123.jpg")',
        },
      });
      const result = convertSiyuanNote(note);
      expect(result.markdown).toContain('banner: .assets/images/photo.jpg');
    });

    it('skips frontmatter when no extractable properties', () => {
      const note = makeSyNote('Plain', [paragraphNode([textNode('Content')])]);
      const result = convertSiyuanNote(note);
      expect(result.markdown).not.toContain('---');
    });
  });

  describe('buildBlockRefMap', () => {
    it('builds ID → title map', () => {
      const docs = [
        { ID: 'abc-123', Properties: { title: 'My Note' } },
        { ID: 'def-456', Properties: { title: 'Other Note' } },
      ];
      const map = buildBlockRefMap(docs as Record<string, unknown>[]);
      expect(map.get('abc-123')).toBe('My Note');
      expect(map.get('def-456')).toBe('Other Note');
    });

    it('skips entries with missing title', () => {
      const docs = [{ ID: 'abc-123', Properties: {} }];
      const map = buildBlockRefMap(docs as Record<string, unknown>[]);
      expect(map.has('abc-123')).toBe(false);
    });
  });

  describe('buildAvRefMap', () => {
    it('builds AV ID → name map', () => {
      const avs = [
        { id: 'av-001', name: 'Task Tracker' },
        { id: 'av-002', name: 'Resources' },
      ];
      const map = buildAvRefMap(avs as Record<string, unknown>[]);
      expect(map.get('av-001')).toBe('Task Tracker');
      expect(map.get('av-002')).toBe('Resources');
    });

    it('uses ID as fallback when name is empty', () => {
      const avs = [{ id: 'av-003', name: '' }];
      const map = buildAvRefMap(avs as Record<string, unknown>[]);
      expect(map.get('av-003')).toBe('av-003');
    });
  });

  describe('real SiYuan patterns', () => {
    it('converts a note with headings, paragraphs, and lists', () => {
      const note = makeSyNote('Trinity M1', [
        paragraphNode([textNode('A Small format CoreXY printer built with 3030 extrusion.')]),
        headingNode(2, [textNode('Goals')]),
        paragraphNode([textNode('Reuse as much hardware as I can.')]),
        headingNode(2, [textNode('Tasks')]),
        attributeViewNode('av-task', 'kanban'),
      ]);
      const avRefs = new Map([['av-task', 'Task']]);
      const result = convertSiyuanNote(note, emptyBlockRefs, avRefs);
      expect(result.markdown).toContain('A Small format CoreXY printer built with 3030 extrusion.');
      expect(result.markdown).toContain('## Goals');
      expect(result.markdown).toContain('## Tasks');
      expect(result.markdown).toContain('[[Task]]');
    });

    it('converts a note with block references to child notes', () => {
      const blockRefs = new Map([
        ['20250602135059-b2pi02t', 'Box'],
        ['20250602135059-kfrrjtj', 'Motorized turn table'],
      ]);
      const note = makeSyNote('Photo Studio', [
        paragraphNode([
          textNode('Photo box for pictures of projects and 3D scanning/photogrammetry.'),
        ]),
        { Type: 'NodeThematicBreak' } as SiyuanNode,
        headingNode(2, [textNode('Parts')]),
        paragraphNode([blockRefNode('Box', '20250602135059-b2pi02t')]),
        paragraphNode([blockRefNode('Motorized turn table', '20250602135059-kfrrjtj')]),
      ]);
      const result = convertSiyuanNote(note, blockRefs);
      expect(result.markdown).toContain('[[Box]]');
      expect(result.markdown).toContain('[[Motorized turn table]]');
      expect(result.markdown).toContain('---');
    });
  });
});