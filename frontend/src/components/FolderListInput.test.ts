import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/svelte';

vi.mock('@stores/fileTree.svelte', () => ({
  getTree: () => [
    {
      name: 'Projects',
      path: 'Projects',
      is_dir: true,
      children: [
        { name: 'Active', path: 'Projects/Active', is_dir: true, children: [] },
        { name: 'Plan.md', path: 'Projects/Plan.md', is_dir: false, children: null },
      ],
    },
    { name: '.hnotes', path: '.hnotes', is_dir: true, children: [] },
  ],
}));

import FolderListInput from './FolderListInput.svelte';

describe('FolderListInput', () => {
  it('suggests the workspace folders, not files or hidden folders', () => {
    render(FolderListInput, { folders: [], onChange: vi.fn(), label: 'Add folder' });
    const options = [...document.querySelectorAll('datalist option')].map((o) => o.getAttribute('value'));
    expect(options).toEqual(['Projects', 'Projects/Active']);
  });

  it('adds a cleaned folder on Enter, without repeats', async () => {
    const onChange = vi.fn();
    render(FolderListInput, { folders: ['Journal'], onChange, label: 'Add folder' });
    const input = screen.getByLabelText('Add folder');
    await fireEvent.input(input, { target: { value: '/Projects/Active/' } });
    await fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith(['Journal', 'Projects/Active']);
    onChange.mockClear();
    await fireEvent.input(input, { target: { value: 'Journal' } });
    await fireEvent.click(screen.getByText('Add'));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('removes a folder', async () => {
    const onChange = vi.fn();
    render(FolderListInput, { folders: ['Journal', 'Projects'], onChange, label: 'Add folder' });
    await fireEvent.click(screen.getByLabelText('Remove Journal'));
    expect(onChange).toHaveBeenCalledWith(['Projects']);
  });
});
