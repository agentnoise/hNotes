import { describe, it, expect, beforeEach } from 'vitest';
import { startEditing, stopEditing, getEditingNodeId } from './diagramEdit.svelte';

describe('diagramEdit store', () => {
  beforeEach(() => {
    stopEditing();
  });

  describe('initial state', () => {
    it('starts with no editing node', () => {
      expect(getEditingNodeId()).toBeNull();
    });
  });

  describe('startEditing', () => {
    it('sets the editing node ID', () => {
      startEditing('node-1');
      expect(getEditingNodeId()).toBe('node-1');
    });

    it('switches to a different editing node', () => {
      startEditing('node-1');
      startEditing('node-2');
      expect(getEditingNodeId()).toBe('node-2');
    });
  });

  describe('stopEditing', () => {
    it('clears the editing node ID', () => {
      startEditing('node-1');
      stopEditing();
      expect(getEditingNodeId()).toBeNull();
    });

    it('is a no-op when not editing', () => {
      stopEditing();
      expect(getEditingNodeId()).toBeNull();
    });
  });

  describe('switching nodes', () => {
    it('replaces the previous editing node', () => {
      startEditing('node-a');
      expect(getEditingNodeId()).toBe('node-a');
      startEditing('node-b');
      expect(getEditingNodeId()).toBe('node-b');
      stopEditing();
      expect(getEditingNodeId()).toBeNull();
    });
  });
});