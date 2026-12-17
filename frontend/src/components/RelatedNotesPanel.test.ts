import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/svelte';

const state = vi.hoisted(() => ({ semantic: true }));
vi.mock('@api/client', () => ({ getRelatedNotes: vi.fn() }));
vi.mock('@stores/workspaceStore.svelte', () => ({ getActiveWorkspace: () => ({ root_path: '/ws' }) }));
vi.mock('@stores/search.svelte', () => ({ isSemanticEnabled: () => state.semantic }));
vi.mock('@stores/tabs.svelte', () => ({ openTab: vi.fn() }));

import { getRelatedNotes } from '@api/client';
import { openTab } from '@stores/tabs.svelte';
import RelatedNotesPanel from './RelatedNotesPanel.svelte';

const related = [
  { path: 'Learning/Debt.md', title: 'Debt', snippet: 'Credit came before coins', score: 0.9 },
  { path: 'Learning/Dawn.md', title: 'The Dawn of Everything', snippet: '', score: 0.8 },
];

beforeEach(() => {
  vi.clearAllMocks();
  state.semantic = true;
});

describe('RelatedNotesPanel', () => {
  it('lists related notes as a section in the page, not a floating widget', async () => {
    vi.mocked(getRelatedNotes).mockResolvedValue(related as never);
    render(RelatedNotesPanel, { path: 'Learning/Money.md' });
    const section = await screen.findByRole('region', { name: 'Related notes' });
    expect(getComputedStyle(section).position).not.toBe('fixed');
    expect(screen.getByText('Credit came before coins')).toBeTruthy();
    await fireEvent.click(screen.getByText('The Dawn of Everything'));
    expect(openTab).toHaveBeenCalledWith('Learning/Dawn.md', { preview: true });
    expect(getRelatedNotes).toHaveBeenCalledWith('Learning/Money.md', '/ws', 5);
  });

  it('renders nothing when semantic search is off', async () => {
    state.semantic = false;
    const { container } = render(RelatedNotesPanel, { path: 'a.md' });
    await Promise.resolve();
    expect(getRelatedNotes).not.toHaveBeenCalled();
    expect(container.querySelector('section')).toBeNull();
  });

  it('renders nothing when there are no related notes', async () => {
    vi.mocked(getRelatedNotes).mockResolvedValue([]);
    const { container } = render(RelatedNotesPanel, { path: 'a.md' });
    await vi.waitFor(() => expect(getRelatedNotes).toHaveBeenCalled());
    expect(container.querySelector('section')).toBeNull();
  });
});
