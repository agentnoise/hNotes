import { describe, expect, it, vi } from 'vitest';
import { createNameJump, onFolderKeydown } from './listKeys';

describe('createNameJump', () => {
  const names = ['Field notes', 'Garden', 'Gear', 'Élan', 'Letters'];

  it('goes to the next name with that letter, and round again', () => {
    const jump = createNameJump(() => 0);
    expect(jump('g', names, 0)).toBe(1);
    expect(jump('g', names, 1)).toBe(2);
    expect(jump('G', names, 2)).toBe(1);
  });

  it('narrows down while typing on, and starts anew after a pause', () => {
    let time = 0;
    const jump = createNameJump(() => time);
    expect(jump('g', names, 0)).toBe(1);
    expect(jump('e', names, 1)).toBe(2);
    time = 3000;
    expect(jump('e', names, 2)).toBe(3); // with its accent
    expect(jump('x', names, 3)).toBe(-1);
  });
});

describe('onFolderKeydown', () => {
  document.body.innerHTML = `<div id="list"><ul>
    <li><div data-file="Beds"><button class="entry entry--folder" aria-expanded="true" id="beds"><span class="entry__name">Beds</span></button></div>
      <div class="inside"><ul><li><div data-file="Beds/A.md"><button class="entry" id="a"><span class="entry__name">A</span></button></div></li></ul></div></li>
    <li><div data-file="Log.md"><button class="entry" id="log"><span class="entry__name">Log</span></button></div>
      <div class="inside"><button class="outline__item" id="h1">One</button><button class="outline__item" id="h2">Two</button></div></li>
    <li><div data-file="Plan.md"><button class="entry" id="plan"><span class="entry__name">Plan</span></button></div></li>
  </ul></div>`;
  const list = document.getElementById('list')!;
  const keys = { jump: createNameJump(() => 0), onEnter: vi.fn(), onLook: vi.fn(), onFolder: vi.fn(), onOut: vi.fn() };
  list.addEventListener('keydown', (e) => onFolderKeydown(e, keys));
  const press = (from: string, key: string, options = {}): string => {
    const el = document.getElementById(from)!;
    el.focus();
    el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }));
    return document.activeElement!.id;
  };

  it('goes from line to line and through the headings, or past them with Shift', () => {
    expect(press('beds', 'ArrowDown')).toBe('a');
    expect(press('log', 'ArrowDown')).toBe('h1');
    expect(press('plan', 'ArrowUp')).toBe('h2');
    expect(press('log', 'ArrowDown', { shiftKey: true })).toBe('plan');
    expect(press('h1', 'ArrowDown', { shiftKey: true })).toBe('plan');
    expect(press('plan', 'ArrowUp', { shiftKey: true })).toBe('log');
    press('h2', 'Enter');
    expect(keys.onEnter).toHaveBeenCalledWith(document.getElementById('h2'));
    keys.onEnter.mockClear();
    expect(press('plan', 'ArrowDown')).toBe('plan');
    expect(press('plan', 'Home')).toBe('beds');
    expect(press('beds', 'End')).toBe('plan');
  });

  it('goes in and out with right and left', () => {
    expect(press('beds', 'ArrowRight')).toBe('a');
    expect(press('a', 'ArrowLeft')).toBe('beds');
    expect(press('log', 'ArrowRight')).toBe('h1');
    expect(press('h1', 'ArrowDown')).toBe('h2');
    expect(press('h2', 'ArrowDown')).toBe('plan');
    expect(press('h2', 'ArrowLeft')).toBe('log');
    press('plan', 'ArrowLeft');
    expect(keys.onOut).toHaveBeenCalledTimes(1);
  });

  it('opens, looks, and turns to a folder', () => {
    press('plan', 'Enter');
    expect(keys.onEnter).toHaveBeenCalledWith(document.getElementById('plan'));
    press('plan', ' ');
    expect(keys.onLook).toHaveBeenCalledWith(document.getElementById('plan'));
    press('beds', 'Enter');
    expect(keys.onFolder).toHaveBeenCalledWith('Beds');
  });

  it('jumps to a name, and leaves shortcuts alone', () => {
    expect(press('beds', 'p')).toBe('plan');
    expect(press('beds', 'p', { ctrlKey: true })).toBe('beds');
  });
});
