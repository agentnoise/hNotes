/**
 * Unit tests for aiSlashCommands utility.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  SYSTEM_PROMPTS,
  aiAskAction,
  aiSummarizeAction,
  aiImproveAction,
  aiTranslateAction,
  resetAiSlashStore,
} from '@utils/aiSlashCommands';

// Mock the API and stores
const mockComplete = vi.fn();
const mockGetIsConfigured = vi.fn();
const mockGetConfig = vi.fn();
const mockLoadConfig = vi.fn();
const mockOpenPromptModal = vi.fn();
const mockShowToast = vi.fn();
const mockRequestOpenSettings = vi.fn();

vi.mock('@api/ai', () => ({
  complete: (...args: unknown[]) => mockComplete(...args),
}));

vi.mock('@stores/aiConfig.svelte', () => ({
  getIsConfigured: () => mockGetIsConfigured(),
  getConfig: () => mockGetConfig(),
  loadConfig: () => mockLoadConfig(),
}));

vi.mock('@stores/aiPromptModal.svelte', () => ({
  openPromptModal: (opts: unknown) => mockOpenPromptModal(opts),
}));

vi.mock('@stores/toast.svelte', () => ({
  showToast: (msg: string) => mockShowToast(msg),
}));

vi.mock('@stores/settings.svelte', () => ({
  requestOpenSettings: (section: string) => mockRequestOpenSettings(section),
}));

function createMockEditor(selectedText = '', fullText = '') {
  const from = selectedText ? 0 : 0;
  const to = selectedText ? selectedText.length : 0;

  let editorContent = fullText || selectedText;

  const run = vi.fn();
  const chain = () => ({
    focus: () => ({
      deleteSelection: () => ({ insertContent: (_c: string) => ({ run }) }),
      deleteRange: (_range: { from: number; to: number }) => ({ run }),
      insertContent: (content: string) => {
        editorContent = content.replace(/<\/?p>/g, '');
        return { run };
      },
    }),
  });

  return {
    state: {
      selection: { from, to },
      doc: {
        textContent: fullText || selectedText,
        textBetween: (f: number, t: number, _sep: string) => {
          if (f === t) return '';
          return fullText || selectedText;
        },
        descendants: (cb: (node: { isText: boolean; text?: string }, pos: number) => boolean | void) => {
          if (editorContent) {
            cb({ isText: true, text: editorContent }, 0);
          }
        },
      },
    },
    chain,
  } as any;
}

describe('aiSlashCommands', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetAiSlashStore();
  });

  describe('SYSTEM_PROMPTS', () => {
    it('has prompts for all five commands', () => {
      expect(SYSTEM_PROMPTS.ask).toBeDefined();
      expect(SYSTEM_PROMPTS.write).toBeDefined();
      expect(SYSTEM_PROMPTS.summarize).toBeDefined();
      expect(SYSTEM_PROMPTS.improve).toBeDefined();
      expect(SYSTEM_PROMPTS.translate).toBeDefined();
    });

    it('ask prompt mentions answering questions', () => {
      expect(SYSTEM_PROMPTS.ask.toLowerCase()).toContain('answer');
    });

    it('improve prompt mentions returning only improved text', () => {
      expect(SYSTEM_PROMPTS.improve.toLowerCase()).toContain('only the improved text');
    });

    it('translate prompt mentions target language', () => {
      expect(SYSTEM_PROMPTS.translate.toLowerCase()).toContain('translate');
    });
  });

  describe('when AI is not configured', () => {
    it('shows toast and opens settings for summarize', async () => {
      mockGetConfig.mockReturnValue(null);
      mockGetIsConfigured.mockReturnValue(false);
      mockLoadConfig.mockResolvedValue(undefined);
      const editor = createMockEditor();

      await aiSummarizeAction(editor);

      expect(mockShowToast).toHaveBeenCalledWith(
        expect.stringContaining('not configured')
      );
      expect(mockRequestOpenSettings).toHaveBeenCalledWith('ai');
    });

    it('shows toast for ask', async () => {
      mockGetConfig.mockReturnValue(null);
      mockGetIsConfigured.mockReturnValue(false);
      mockLoadConfig.mockResolvedValue(undefined);
      const editor = createMockEditor();

      await aiAskAction(editor);

      expect(mockShowToast).toHaveBeenCalledWith(
        expect.stringContaining('not configured')
      );
    });

    it('loads config if not yet loaded', async () => {
      mockGetConfig.mockReturnValueOnce(null).mockReturnValueOnce({ provider: 'ollama', endpoint: 'http://localhost:11434', model: 'llama3.2' });
      mockGetIsConfigured.mockReturnValueOnce(false).mockReturnValueOnce(true);
      mockLoadConfig.mockResolvedValue(undefined);
      mockComplete.mockResolvedValue({ content: 'result' });
      const editor = createMockEditor('text');

      await aiSummarizeAction(editor);

      expect(mockLoadConfig).toHaveBeenCalled();
    });
  });

  describe('when prompt is cancelled', () => {
    it('ask does nothing if user cancels', async () => {
      mockGetConfig.mockReturnValue({ provider: 'ollama', model: 'llama3.2' });
      mockGetIsConfigured.mockReturnValue(true);
      mockOpenPromptModal.mockResolvedValue(null);
      const editor = createMockEditor();

      await aiAskAction(editor);

      expect(mockComplete).not.toHaveBeenCalled();
    });

    it('translate does nothing if user cancels', async () => {
      mockGetConfig.mockReturnValue({ provider: 'ollama', model: 'llama3.2' });
      mockGetIsConfigured.mockReturnValue(true);
      mockOpenPromptModal.mockResolvedValue(null);
      const editor = createMockEditor();

      await aiTranslateAction(editor);

      expect(mockComplete).not.toHaveBeenCalled();
    });
  });

  describe('successful completion', () => {
    it('summarize sends request with correct system prompt', async () => {
      mockGetIsConfigured.mockReturnValue(true);
      mockGetConfig.mockReturnValue({ model: 'llama3.2' });
      mockComplete.mockResolvedValue({ content: 'Summary text' });
      const editor = createMockEditor('Some long text to summarize');

      await aiSummarizeAction(editor);

      expect(mockComplete).toHaveBeenCalledWith(
        expect.objectContaining({
          system: SYSTEM_PROMPTS.summarize,
          model: 'llama3.2',
        })
      );
    });

    it('improve sends request with correct prompt', async () => {
      mockGetIsConfigured.mockReturnValue(true);
      mockGetConfig.mockReturnValue({ model: 'llama3.2' });
      mockComplete.mockResolvedValue({ content: 'Improved text' });
      const editor = createMockEditor('Some draft text');

      await aiImproveAction(editor);

      expect(mockComplete).toHaveBeenCalledWith(
        expect.objectContaining({
          system: SYSTEM_PROMPTS.improve,
        })
      );
    });
  });

  describe('error handling', () => {
    it('shows toast for timeout errors', async () => {
      mockGetIsConfigured.mockReturnValue(true);
      mockGetConfig.mockReturnValue({ model: 'llama3.2' });
      const error = new Error('AI request timed out');
      mockComplete.mockRejectedValue(error);
      const editor = createMockEditor('text');

      await aiSummarizeAction(editor);

      expect(mockShowToast).toHaveBeenCalledWith(
        expect.stringContaining('timed out')
      );
    });

    it('shows toast for model not found errors', async () => {
      mockGetIsConfigured.mockReturnValue(true);
      mockGetConfig.mockReturnValue({ model: 'llama3.2' });
      const error = new Error('Model not found');
      mockComplete.mockRejectedValue(error);
      const editor = createMockEditor('text');

      await aiSummarizeAction(editor);

      expect(mockShowToast).toHaveBeenCalledWith(
        expect.stringContaining('not found')
      );
    });

    it('shows toast for empty AI response', async () => {
      mockGetIsConfigured.mockReturnValue(true);
      mockGetConfig.mockReturnValue({ model: 'llama3.2' });
      mockComplete.mockResolvedValue({ content: '' });
      const editor = createMockEditor('text');

      await aiSummarizeAction(editor);

      expect(mockShowToast).toHaveBeenCalledWith(
        expect.stringContaining('empty')
      );
    });
  });

  describe('ask and write with prompts', () => {
    it('ask sends the user question with selected text', async () => {
      mockGetIsConfigured.mockReturnValue(true);
      mockGetConfig.mockReturnValue({ model: 'llama3.2' });
      mockOpenPromptModal.mockResolvedValue('What is this about?');
      mockComplete.mockResolvedValue({ content: 'It is about testing' });
      const editor = createMockEditor('test content');

      await aiAskAction(editor);

      expect(mockOpenPromptModal).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Ask AI' })
      );
      expect(mockComplete).toHaveBeenCalledWith(
        expect.objectContaining({
          prompt: 'What is this about?',
          system: SYSTEM_PROMPTS.ask,
        })
      );
    });

    it('translate sends with target language in prompt', async () => {
      mockGetIsConfigured.mockReturnValue(true);
      mockGetConfig.mockReturnValue({ model: 'llama3.2' });
      mockOpenPromptModal.mockResolvedValue('French');
      mockComplete.mockResolvedValue({ content: 'Bonjour le monde' });
      const editor = createMockEditor('Hello world');

      await aiTranslateAction(editor);

      expect(mockComplete).toHaveBeenCalledWith(
        expect.objectContaining({
          prompt: 'Translate to French',
        })
      );
    });
  });

  describe('model fallback', () => {
    it('uses undefined model when config has no model', async () => {
      mockGetIsConfigured.mockReturnValue(true);
      mockGetConfig.mockReturnValue({ model: null });
      mockComplete.mockResolvedValue({ content: 'result' });
      const editor = createMockEditor('text');

      await aiSummarizeAction(editor);

      expect(mockComplete).toHaveBeenCalledWith(
        expect.objectContaining({ model: undefined })
      );
    });
  });
});