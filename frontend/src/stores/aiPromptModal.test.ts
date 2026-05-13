/**
 * Unit tests for aiPromptModal store.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import {
  getIsOpen,
  getTitle,
  getMessage,
  getPlaceholder,
  getSubmitLabel,
  openPromptModal,
  submitPromptModal,
  cancelPromptModal,
  resetStore,
} from '@stores/aiPromptModal.svelte';

describe('aiPromptModal store', () => {
  beforeEach(() => {
    resetStore();
  });

  it('starts closed', () => {
    expect(getIsOpen()).toBe(false);
  });

  it('opens with correct options and returns a promise', async () => {
    const promise = openPromptModal({
      title: 'Ask AI',
      message: 'Type your question',
      placeholder: 'Question...',
      submitLabel: 'Ask',
    });

    expect(getIsOpen()).toBe(true);
    expect(getTitle()).toBe('Ask AI');
    expect(getMessage()).toBe('Type your question');
    expect(getPlaceholder()).toBe('Question...');
    expect(getSubmitLabel()).toBe('Ask');

    submitPromptModal('my question');
    const result = await promise;
    expect(result).toBe('my question');
    expect(getIsOpen()).toBe(false);
  });

  it('resolves with null when cancelled', async () => {
    const promise = openPromptModal({
      title: 'Translate',
      message: 'Target language?',
    });

    cancelPromptModal();
    const result = await promise;
    expect(result).toBeNull();
    expect(getIsOpen()).toBe(false);
  });

  it('uses default values when options are omitted', async () => {
    const promise = openPromptModal({
      title: 'Test',
      message: 'Enter value',
    });

    expect(getPlaceholder()).toBe('');
    expect(getSubmitLabel()).toBe('OK');

    submitPromptModal('hello');
    await promise;
  });

  it('trims whitespace from submitted value', async () => {
    const promise = openPromptModal({
      title: 'Test',
      message: 'Enter value',
    });

    submitPromptModal('  spaced  ');
    const result = await promise;
    expect(result).toBe('spaced');
  });

  it('resolves with null when empty string is submitted', async () => {
    const promise = openPromptModal({
      title: 'Test',
      message: 'Enter value',
    });

    submitPromptModal('   ');
    const result = await promise;
    expect(result).toBeNull();
  });

  it('resetStore clears all state', () => {
    openPromptModal({
      title: 'Before reset',
      message: 'test',
    });

    expect(getIsOpen()).toBe(true);

    resetStore();

    expect(getIsOpen()).toBe(false);
    expect(getTitle()).toBe('');
    expect(getMessage()).toBe('');
  });
});