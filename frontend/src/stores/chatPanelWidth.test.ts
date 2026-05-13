import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('@utils/storage', () => ({
  safeGetItem: vi.fn(() => null),
  safeSetItem: vi.fn(),
}));

import {
  getChatPanelWidth,
  setChatPanelWidth,
  getChatPanelMinWidth,
  getChatPanelMaxWidth,
} from './chatPanelWidth.svelte';

describe('chatPanelWidth store', () => {
  beforeEach(() => {
    // Reset to default by setting to default
    setChatPanelWidth(380);
  });

  it('starts with default width when nothing stored', () => {
    expect(getChatPanelWidth()).toBe(380);
  });

  it('sets and retrieves width', () => {
    setChatPanelWidth(450);
    expect(getChatPanelWidth()).toBe(450);
  });

  it('clamps width to minimum', () => {
    setChatPanelWidth(100);
    expect(getChatPanelWidth()).toBe(getChatPanelMinWidth());
    expect(getChatPanelMinWidth()).toBe(280);
  });

  it('clamps width to maximum', () => {
    setChatPanelWidth(999);
    expect(getChatPanelWidth()).toBe(getChatPanelMaxWidth());
    expect(getChatPanelMaxWidth()).toBe(600);
  });

  it('returns min and max constants', () => {
    expect(getChatPanelMinWidth()).toBe(280);
    expect(getChatPanelMaxWidth()).toBe(600);
  });
});