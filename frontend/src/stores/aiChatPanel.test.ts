import { describe, it, expect, beforeEach } from 'vitest';

import {
  getPendingQuote,
  quoteInChat,
  takePendingQuote,
  getIsOpen,
  toggleChatPanel,
  openChatPanel,
  closeChatPanel,
  resetStore,
} from './aiChatPanel.svelte';

beforeEach(() => {
  resetStore();
});

describe('aiChatPanel store', () => {
  describe('initial state', () => {
    it('starts closed', () => {
      expect(getIsOpen()).toBe(false);
    });
  });

  describe('toggleChatPanel', () => {
    it('toggles from closed to open', () => {
      expect(getIsOpen()).toBe(false);
      toggleChatPanel();
      expect(getIsOpen()).toBe(true);
    });

    it('toggles from open to closed', () => {
      openChatPanel();
      expect(getIsOpen()).toBe(true);
      toggleChatPanel();
      expect(getIsOpen()).toBe(false);
    });
  });

  describe('openChatPanel', () => {
    it('opens the panel', () => {
      expect(getIsOpen()).toBe(false);
      openChatPanel();
      expect(getIsOpen()).toBe(true);
    });

    it('stays open if called multiple times', () => {
      openChatPanel();
      openChatPanel();
      expect(getIsOpen()).toBe(true);
    });
  });

  describe('closeChatPanel', () => {
    it('closes the panel', () => {
      openChatPanel();
      expect(getIsOpen()).toBe(true);
      closeChatPanel();
      expect(getIsOpen()).toBe(false);
    });

    it('stays closed if called when already closed', () => {
      closeChatPanel();
      expect(getIsOpen()).toBe(false);
    });
  });

  describe('resetStore', () => {
    it('resets to closed state', () => {
      openChatPanel();
      expect(getIsOpen()).toBe(true);
      resetStore();
      expect(getIsOpen()).toBe(false);
    });
  });
});
describe('quoteInChat', () => {
  beforeEach(() => resetStore());
  it('opens the panel and hands the passage over once', () => {
    quoteInChat('Heat helps.');
    expect(getIsOpen()).toBe(true);
    expect(getPendingQuote()).toBe('Heat helps.');
    expect(takePendingQuote()).toBe('Heat helps.');
    expect(takePendingQuote()).toBeNull();
  });
});
