/**
 * Svelte component bindings for the curated glyph allow-list.
 * Kept separate from `iconGlyphs.ts` so the pure-data file (allow-list,
 * type guards) stays vitest-friendly without needing the svelte transform.
 *
 * Tree-shake-friendly: each `lucide-svelte/icons/<name>` is its own module,
 * so only the icons referenced here ship in the bundle.
 */

import type { Component } from 'svelte';

import Folder from 'lucide-svelte/icons/folder';
import FolderOpen from 'lucide-svelte/icons/folder-open';
import File from 'lucide-svelte/icons/file';
import FileText from 'lucide-svelte/icons/file-text';
import Image from 'lucide-svelte/icons/image';
import Book from 'lucide-svelte/icons/book';
import Target from 'lucide-svelte/icons/target';
import Gem from 'lucide-svelte/icons/gem';
import Home from 'lucide-svelte/icons/house';
import Wrench from 'lucide-svelte/icons/wrench';
import LampDesk from 'lucide-svelte/icons/lamp-desk';
import Archive from 'lucide-svelte/icons/archive';
import Trash2 from 'lucide-svelte/icons/trash-2';
import Bookmark from 'lucide-svelte/icons/bookmark';
import Pin from 'lucide-svelte/icons/pin';
import Star from 'lucide-svelte/icons/star';
import Tag from 'lucide-svelte/icons/tag';
import ListChecks from 'lucide-svelte/icons/list-checks';
import CalendarDays from 'lucide-svelte/icons/calendar-days';
import Database from 'lucide-svelte/icons/database';
import GitFork from 'lucide-svelte/icons/git-fork';
import Palette from 'lucide-svelte/icons/palette';

import type { IconGlyph } from './iconGlyphs';

export const iconGlyphComponents: Record<IconGlyph, Component> = {
  folder: Folder as unknown as Component,
  'folder-open': FolderOpen as unknown as Component,
  file: File as unknown as Component,
  'file-text': FileText as unknown as Component,
  image: Image as unknown as Component,
  book: Book as unknown as Component,
  target: Target as unknown as Component,
  gem: Gem as unknown as Component,
  home: Home as unknown as Component,
  wrench: Wrench as unknown as Component,
  'lamp-desk': LampDesk as unknown as Component,
  archive: Archive as unknown as Component,
  'trash-2': Trash2 as unknown as Component,
  bookmark: Bookmark as unknown as Component,
  pin: Pin as unknown as Component,
  star: Star as unknown as Component,
  tag: Tag as unknown as Component,
  'list-checks': ListChecks as unknown as Component,
  'calendar-days': CalendarDays as unknown as Component,
  database: Database as unknown as Component,
  'git-fork': GitFork as unknown as Component,
  palette: Palette as unknown as Component,
};
