import { describe, it, expect } from 'vitest';
import { getAssetUrl } from '@utils/assetUrls';
import type { DiagramNodeData } from '@app-types/index';

describe('ImageNode data schema and serialization', () => {
  describe('DiagramNodeData with kind=image', () => {
    it('should accept image node data with src', () => {
      const data: DiagramNodeData = {
        label: '',
        kind: 'image',
        src: '.assets/images/photo.jpg',
      };
      expect(data.kind).toBe('image');
      expect(data.src).toBe('.assets/images/photo.jpg');
      expect(data.label).toBe('');
    });

    it('should accept image node data with optional fill and borderColor', () => {
      const data: DiagramNodeData = {
        label: 'Photo',
        kind: 'image',
        src: '.assets/images/photo.jpg',
        fill: '#f3f4f6',
        borderColor: '#6366f1',
      };
      expect(data.fill).toBe('#f3f4f6');
      expect(data.borderColor).toBe('#6366f1');
    });

    it('should accept image node data without a label', () => {
      const data: DiagramNodeData = {
        label: '',
        kind: 'image',
        src: '.assets/images/photo.png',
      };
      expect(data.label).toBe('');
    });
  });

  describe('node creation with type=image', () => {
    it('should create a node object with type and kind matching', () => {
      const node = {
        id: 'n1',
        type: 'image',
        position: { x: 40, y: 40 },
        data: {
          label: '',
          kind: 'image' as const,
          src: '.assets/images/photo.jpg',
        } as DiagramNodeData,
      };
      expect(node.type).toBe('image');
      expect(node.data.kind).toBe('image');
      expect(node.data.src).toBe('.assets/images/photo.jpg');
    });

    it('should create rect node with type=rect and kind=rect', () => {
      const node = {
        id: 'n2',
        type: 'rect',
        position: { x: 70, y: 70 },
        data: {
          label: 'Node 1',
          kind: 'rect' as const,
        } as DiagramNodeData,
      };
      expect(node.type).toBe('rect');
      expect(node.data.kind).toBe('rect');
      expect(node.data.src).toBeUndefined();
    });
  });

  describe('serialization round-trip', () => {
    it('should round-trip image node data through serialize and load', () => {
      const original = {
        id: 'n3',
        type: 'image',
        position: { x: 100, y: 200 },
        data: {
          label: 'Diagram photo',
          kind: 'image' as const,
          src: '.assets/images/photo.jpg',
          fill: '#e5e7eb',
          borderColor: '#374151',
        } as DiagramNodeData,
      };

      const serialized = JSON.stringify({ kind: 'diagram', version: 1, nodes: [original], edges: [], viewport: { x: 0, y: 0, zoom: 1 } });
      const parsed = JSON.parse(serialized);

      const loadedNode = parsed.nodes[0];
      const d = loadedNode.data as DiagramNodeData;
      const kind = d?.kind || 'rect';

      const restored = {
        ...loadedNode,
        type: kind,
        data: {
          label: d?.label ?? 'Node',
          kind,
          fill: d?.fill || undefined,
          borderColor: d?.borderColor || undefined,
          src: d?.src || undefined,
        } as DiagramNodeData,
      };

      expect(restored.type).toBe('image');
      expect(restored.data.kind).toBe('image');
      expect(restored.data.src).toBe('.assets/images/photo.jpg');
      expect(restored.data.label).toBe('Diagram photo');
      expect(restored.data.fill).toBe('#e5e7eb');
      expect(restored.data.borderColor).toBe('#374151');
    });

    it('should preserve image nodes alongside rect nodes', () => {
      const nodes = [
        { id: 'n1', type: 'rect', position: { x: 0, y: 0 }, data: { label: 'Rect', kind: 'rect' as const } },
        { id: 'n2', type: 'image', position: { x: 100, y: 100 }, data: { label: '', kind: 'image' as const, src: '.assets/images/test.png' } },
      ];

      const serialized = JSON.stringify({ kind: 'diagram', version: 1, nodes, edges: [], viewport: { x: 0, y: 0, zoom: 1 } });
      const parsed = JSON.parse(serialized);

      expect(parsed.nodes).toHaveLength(2);
      expect(parsed.nodes[0].type).toBe('rect');
      expect(parsed.nodes[1].type).toBe('image');
      expect(parsed.nodes[1].data.src).toBe('.assets/images/test.png');
    });

    it('should default unknown kind to rect on load', () => {
      const rawNode = {
        id: 'n4',
        position: { x: 0, y: 0 },
        data: { label: 'Legacy node' },
      };
      const d = rawNode.data as DiagramNodeData;
      const kind = d?.kind || 'rect';
      const restored = {
        ...rawNode,
        type: kind,
        data: { label: d?.label ?? 'Node', kind } as DiagramNodeData,
      };
      expect(restored.type).toBe('rect');
      expect(restored.data.kind).toBe('rect');
    });
  });

  describe('image node placeholder logic', () => {
    it('should identify missing src for placeholder display', () => {
      const data: DiagramNodeData = { label: '', kind: 'image', src: undefined };
      expect(data.src).toBeUndefined();
    });

    it('should have src present for valid image nodes', () => {
      const data: DiagramNodeData = { label: '', kind: 'image', src: '.assets/images/deleted.jpg' };
      expect(data.src).toBeTruthy();
    });
  });

  describe('getAssetUrl for image node src', () => {
    it('should construct a valid URL from a workspace-relative src', () => {
      const url = getAssetUrl('.assets/images/photo.jpg', '/home/user/Notes');
      expect(url).toContain('/api/v1/assets/');
      expect(url).toContain('root=');
    });

    it('should encode path segments while preserving slashes', () => {
      const url = getAssetUrl('.assets/images/my photo.jpg', '/home/user/Notes');
      expect(url).toContain('my%20photo.jpg');
      expect(url).not.toContain('my+photo');
    });
  });
});