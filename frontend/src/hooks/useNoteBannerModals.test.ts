import { describe, it, expect, vi } from 'vitest';
import {
  createBannerModalHandlers,
  type BannerModalContext,
  type BannerModalFlags,
} from './useNoteBannerModals';

function makeCtx(): {
  flags: BannerModalFlags;
  ctx: BannerModalContext;
  getContent: ReturnType<typeof vi.fn>;
  setContent: ReturnType<typeof vi.fn>;
  setBannerInContent: ReturnType<typeof vi.fn>;
} {
  const flags: BannerModalFlags = { promptOpen: false, removeConfirmOpen: false };
  const getContent = vi.fn(() => 'CURRENT');
  const setContent = vi.fn();
  const setBannerInContent = vi.fn((c: string, p: string | null) =>
    p === null ? `${c}--NO-BANNER` : `${c}--banner:${p}`,
  );
  const ctx: BannerModalContext = {
    flags,
    getContent,
    setContent,
    setBannerInContent,
  };
  return { flags, ctx, getContent, setContent, setBannerInContent };
}

describe('createBannerModalHandlers', () => {
  it('onSetBanner opens the prompt', () => {
    const { flags, ctx } = makeCtx();
    const h = createBannerModalHandlers(ctx);
    h.onSetBanner();
    expect(flags.promptOpen).toBe(true);
    expect(flags.removeConfirmOpen).toBe(false);
  });

  it('onPromptSubmit closes the prompt and applies the banner', () => {
    const { flags, ctx, getContent, setContent, setBannerInContent } = makeCtx();
    flags.promptOpen = true;
    const h = createBannerModalHandlers(ctx);

    h.onPromptSubmit('/path/to/banner.png');

    expect(flags.promptOpen).toBe(false);
    expect(getContent).toHaveBeenCalledOnce();
    expect(setBannerInContent).toHaveBeenCalledWith('CURRENT', '/path/to/banner.png');
    expect(setContent).toHaveBeenCalledWith('CURRENT--banner:/path/to/banner.png');
  });

  it('onPromptCancel closes the prompt without touching content', () => {
    const { flags, ctx, getContent, setContent } = makeCtx();
    flags.promptOpen = true;
    const h = createBannerModalHandlers(ctx);

    h.onPromptCancel();

    expect(flags.promptOpen).toBe(false);
    expect(getContent).not.toHaveBeenCalled();
    expect(setContent).not.toHaveBeenCalled();
  });

  it('onRemoveBanner pivots from prompt to remove-confirm', () => {
    const { flags, ctx } = makeCtx();
    flags.promptOpen = true;
    const h = createBannerModalHandlers(ctx);

    h.onRemoveBanner();

    expect(flags.promptOpen).toBe(false);
    expect(flags.removeConfirmOpen).toBe(true);
  });

  it('onRemoveConfirm clears the banner via setBannerInContent(null)', () => {
    const { flags, ctx, setBannerInContent, setContent } = makeCtx();
    flags.removeConfirmOpen = true;
    const h = createBannerModalHandlers(ctx);

    h.onRemoveConfirm();

    expect(flags.removeConfirmOpen).toBe(false);
    expect(setBannerInContent).toHaveBeenCalledWith('CURRENT', null);
    expect(setContent).toHaveBeenCalledWith('CURRENT--NO-BANNER');
  });

  it('onRemoveCancel closes the confirm without touching content', () => {
    const { flags, ctx, getContent, setContent } = makeCtx();
    flags.removeConfirmOpen = true;
    const h = createBannerModalHandlers(ctx);

    h.onRemoveCancel();

    expect(flags.removeConfirmOpen).toBe(false);
    expect(getContent).not.toHaveBeenCalled();
    expect(setContent).not.toHaveBeenCalled();
  });

  it('full flow: open → submit → re-open → remove → confirm', () => {
    const { flags, ctx } = makeCtx();
    const h = createBannerModalHandlers(ctx);

    h.onSetBanner();
    expect(flags.promptOpen).toBe(true);

    h.onPromptSubmit('a.png');
    expect(flags.promptOpen).toBe(false);

    h.onSetBanner();
    expect(flags.promptOpen).toBe(true);

    h.onRemoveBanner();
    expect(flags.promptOpen).toBe(false);
    expect(flags.removeConfirmOpen).toBe(true);

    h.onRemoveConfirm();
    expect(flags.removeConfirmOpen).toBe(false);
  });
});
