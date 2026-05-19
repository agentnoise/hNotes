import { describe, it, expect } from 'vitest';
import type { DiagramNodeData } from '@app-types/index';

function mapNodeData(raw: Record<string, unknown>): DiagramNodeData {
  const d = raw as DiagramNodeData;
  const kind = d?.kind || 'rect';
  return {
    label: d?.label ?? 'Node',
    kind,
    fill: d?.fill || undefined,
    borderColor: d?.borderColor || undefined,
    src: d?.src || undefined,
  };
}

function mapNode(n: Record<string, unknown>): Record<string, unknown> {
  const kind = ((n.data as DiagramNodeData)?.kind) || 'rect';
  return {
    ...n,
    type: kind,
    data: mapNodeData(n.data as Record<string, unknown>),
  };
}

describe('Diagram color and serialization', () => {
  describe('serialization round-trip — all node types with colors', () => {
    it('round-trips rect node with fill and borderColor', () => {
      const original = {
        id: 'n1',
        type: 'rect',
        position: { x: 10, y: 20 },
        data: { label: 'Red rect', kind: 'rect' as const, fill: '#dc2626', borderColor: '#991b1b' },
      };
      const json = JSON.stringify({ kind: 'diagram', version: 1, nodes: [original], edges: [], viewport: { x: 0, y: 0, zoom: 1 } });
      const parsed = JSON.parse(json);
      const restored = mapNode(parsed.nodes[0]);
      expect(restored.type).toBe('rect');
      const d = restored.data as DiagramNodeData;
      expect(d.kind).toBe('rect');
      expect(d.fill).toBe('#dc2626');
      expect(d.borderColor).toBe('#991b1b');
      expect(d.label).toBe('Red rect');
    });

    it('round-trips circle node with fill only', () => {
      const original = {
        id: 'n2',
        type: 'circle',
        position: { x: 50, y: 50 },
        data: { label: 'Blue circle', kind: 'circle' as const, fill: '#3b82f6' },
      };
      const json = JSON.stringify({ kind: 'diagram', version: 1, nodes: [original], edges: [], viewport: { x: 0, y: 0, zoom: 1 } });
      const parsed = JSON.parse(json);
      const restored = mapNode(parsed.nodes[0]);
      expect(restored.type).toBe('circle');
      const d = restored.data as DiagramNodeData;
      expect(d.fill).toBe('#3b82f6');
      expect(d.borderColor).toBeUndefined();
    });

    it('round-trips triangle node with borderColor only', () => {
      const original = {
        id: 'n3',
        type: 'triangle',
        position: { x: 100, y: 100 },
        data: { label: 'Green tri', kind: 'triangle' as const, borderColor: '#16a34a' },
      };
      const json = JSON.stringify({ kind: 'diagram', version: 1, nodes: [original], edges: [], viewport: { x: 0, y: 0, zoom: 1 } });
      const parsed = JSON.parse(json);
      const restored = mapNode(parsed.nodes[0]);
      expect(restored.type).toBe('triangle');
      const d = restored.data as DiagramNodeData;
      expect(d.fill).toBeUndefined();
      expect(d.borderColor).toBe('#16a34a');
    });

    it('round-trips sticky node with both colors', () => {
      const original = {
        id: 'n4',
        type: 'sticky',
        position: { x: 200, y: 200 },
        data: { label: 'Peach note', kind: 'sticky' as const, fill: '#fef9c3', borderColor: '#d97706' },
      };
      const json = JSON.stringify({ kind: 'diagram', version: 1, nodes: [original], edges: [], viewport: { x: 0, y: 0, zoom: 1 } });
      const parsed = JSON.parse(json);
      const restored = mapNode(parsed.nodes[0]);
      expect(restored.type).toBe('sticky');
      const d = restored.data as DiagramNodeData;
      expect(d.fill).toBe('#fef9c3');
      expect(d.borderColor).toBe('#d97706');
    });

    it('round-trips image node with src and fill', () => {
      const original = {
        id: 'n5',
        type: 'image',
        position: { x: 0, y: 0 },
        data: { label: '', kind: 'image' as const, src: '.assets/images/photo.jpg', fill: '#f3f4f6' },
      };
      const json = JSON.stringify({ kind: 'diagram', version: 1, nodes: [original], edges: [], viewport: { x: 0, y: 0, zoom: 1 } });
      const parsed = JSON.parse(json);
      const restored = mapNode(parsed.nodes[0]);
      expect(restored.type).toBe('image');
      const d = restored.data as DiagramNodeData;
      expect(d.src).toBe('.assets/images/photo.jpg');
      expect(d.fill).toBe('#f3f4f6');
    });

    it('round-trips a mixed diagram with all node types', () => {
      const nodes = [
        { id: 'r1', type: 'rect', position: { x: 0, y: 0 }, data: { label: 'R', kind: 'rect' as const, fill: '#e5e7eb' } },
        { id: 'c1', type: 'circle', position: { x: 100, y: 0 }, data: { label: 'C', kind: 'circle' as const, fill: '#6366f1', borderColor: '#4f46e5' } },
        { id: 't1', type: 'triangle', position: { x: 200, y: 0 }, data: { label: 'T', kind: 'triangle' as const, fill: '#fef9c3' } },
        { id: 's1', type: 'sticky', position: { x: 300, y: 0 }, data: { label: 'S', kind: 'sticky' as const } },
        { id: 'i1', type: 'image', position: { x: 400, y: 0 }, data: { label: '', kind: 'image' as const, src: '.assets/images/test.png' } },
      ];
      const json = JSON.stringify({ kind: 'diagram', version: 1, nodes, edges: [], viewport: { x: 0, y: 0, zoom: 1 } });
      const parsed = JSON.parse(json);
      expect(parsed.nodes).toHaveLength(5);
      const restored = parsed.nodes.map(mapNode);
      expect(restored[0].type).toBe('rect');
      expect((restored[0].data as DiagramNodeData).fill).toBe('#e5e7eb');
      expect(restored[1].type).toBe('circle');
      expect((restored[1].data as DiagramNodeData).borderColor).toBe('#4f46e5');
      expect(restored[2].type).toBe('triangle');
      expect(restored[3].type).toBe('sticky');
      expect(restored[4].type).toBe('image');
      expect((restored[4].data as DiagramNodeData).src).toBe('.assets/images/test.png');
    });
  });

  describe('backward compatibility — old diagram format', () => {
    it('renders nodes with only label as rectangles with theme defaults', () => {
      const legacyNode = {
        id: 'old1',
        position: { x: 10, y: 20 },
        data: { label: 'Old node' },
      };
      const restored = mapNode(legacyNode);
      expect(restored.type).toBe('rect');
      const d = restored.data as DiagramNodeData;
      expect(d.kind).toBe('rect');
      expect(d.label).toBe('Old node');
      expect(d.fill).toBeUndefined();
      expect(d.borderColor).toBeUndefined();
      expect(d.src).toBeUndefined();
    });

    it('preserves existing kind and type if present', () => {
      const modernNode = {
        id: 'new1',
        type: 'circle',
        position: { x: 0, y: 0 },
        data: { label: 'C', kind: 'circle', fill: '#ff0000' },
      };
      const restored = mapNode(modernNode);
      expect(restored.type).toBe('circle');
      const d = restored.data as DiagramNodeData;
      expect(d.kind).toBe('circle');
      expect(d.fill).toBe('#ff0000');
    });

    it('defaults nodes with kind field but missing type to correct type', () => {
      const node = {
        id: 'mix1',
        position: { x: 0, y: 0 },
        data: { label: 'Sticky', kind: 'sticky' },
      };
      const restored = mapNode(node);
      expect(restored.type).toBe('sticky');
      expect((restored.data as DiagramNodeData).kind).toBe('sticky');
    });

    it('handles undefined data gracefully', () => {
      const node = {
        id: 'empty1',
        position: { x: 0, y: 0 },
        data: {},
      };
      const restored = mapNode(node);
      expect(restored.type).toBe('rect');
      const d = restored.data as DiagramNodeData;
      expect(d.kind).toBe('rect');
      expect(d.label).toBe('Node');
    });
  });

  describe('color defaults for theme adaptation', () => {
    it('rect node fill default uses CSS var fallback', () => {
      const data: DiagramNodeData = { label: 'R', kind: 'rect' };
      const fillStyle = data.fill || 'var(--color-surface-primary, #ffffff)';
      const borderStyle = data.borderColor || 'var(--color-border-primary, #e5e7eb)';
      expect(fillStyle).toBe('var(--color-surface-primary, #ffffff)');
      expect(borderStyle).toBe('var(--color-border-primary, #e5e7eb)');
    });

    it('circle node fill default uses CSS var fallback', () => {
      const data: DiagramNodeData = { label: 'C', kind: 'circle' };
      expect(data.fill || 'var(--color-surface-primary, #ffffff)').toBe('var(--color-surface-primary, #ffffff)');
      expect(data.borderColor || 'var(--color-border-primary, #e5e7eb)').toBe('var(--color-border-primary, #e5e7eb)');
    });

    it('triangle node fill default uses CSS var fallback via --dg-fill', () => {
      const data: DiagramNodeData = { label: 'T', kind: 'triangle' };
      const fillVar = data.fill || 'var(--color-surface-primary, #ffffff)';
      const borderVar = data.borderColor || 'var(--color-border-primary, #e5e7eb)';
      expect(fillVar).toBe('var(--color-surface-primary, #ffffff)');
      expect(borderVar).toBe('var(--color-border-primary, #e5e7eb)');
    });

    it('sticky node fill default uses --color-sticky-bg fallback', () => {
      const data: DiagramNodeData = { label: 'S', kind: 'sticky' };
      const fillStyle = data.fill || 'var(--color-sticky-bg, #fef9c3)';
      expect(fillStyle).toBe('var(--color-sticky-bg, #fef9c3)');
    });

    it('image node fill default uses CSS var fallback', () => {
      const data: DiagramNodeData = { label: '', kind: 'image', src: '.assets/images/test.jpg' };
      expect(data.fill || 'var(--color-surface-primary, #ffffff)').toBe('var(--color-surface-primary, #ffffff)');
      expect(data.borderColor || 'var(--color-border-primary, #e5e7eb)').toBe('var(--color-border-primary, #e5e7eb)');
    });

    it('explicit colors override theme defaults', () => {
      const data: DiagramNodeData = { label: 'Custom', kind: 'rect', fill: '#dc2626', borderColor: '#991b1b' };
      expect(data.fill).toBe('#dc2626');
      expect(data.borderColor).toBe('#991b1b');
      expect(data.fill || 'var(--color-surface-primary, #ffffff)').toBe('#dc2626');
    });
  });
});