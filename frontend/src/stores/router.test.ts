import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  getCurrentPath,
  getCurrentView,
  getCurrentDatabasePath,
  getCurrentWhiteboardPath,
  navigateToWhiteboard,
  getCurrentDiagramPath,
  navigateToDiagram,
  isRouterInitialized,
  navigateToPath,
  replacePath,
  navigateToRoot,
  navigateToTrash,
  navigateToNotes,
  navigateToDatabase,
  saveScrollPosition,
  getScrollPosition,
  clearScrollPosition,
  saveCursorPosition,
  getCursorPosition,
  clearCursorPosition,
  onPopstate,
  initRouter,
  destroyRouter,
  resetStore,
  pathToUrl,
  urlToPath,
} from './router.svelte';

describe('router store', () => {
  beforeEach(() => {
    resetStore();
    // Reset window.location to root
    window.history.replaceState({}, '', '/');
  });

  afterEach(() => {
    destroyRouter();
    resetStore();
  });

  describe('initial state', () => {
    it('starts with no current path (null)', () => {
      expect(getCurrentPath()).toBeNull();
    });

  it('starts with notes view', () => {
    expect(getCurrentView()).toBe('notes');
  });

  it('starts with null database ID', () => {
    expect(getCurrentDatabasePath()).toBeNull();
  });

    it('starts uninitialized', () => {
      expect(isRouterInitialized()).toBe(false);
    });
  });

  describe('pathToUrl', () => {
    it('encodes a simple note path', () => {
      expect(pathToUrl('hello.md')).toBe('hello.md');
    });

    it('encodes a nested note path', () => {
      expect(pathToUrl('folder/note.md')).toBe('folder/note.md');
    });

    it('encodes special characters in path segments', () => {
      expect(pathToUrl('folder/my note.md')).toBe('folder/my%20note.md');
    });

    it('encodes hash characters', () => {
      expect(pathToUrl('notes/C#.md')).toBe('notes/C%23.md');
    });

    it('handles deeply nested paths', () => {
      expect(pathToUrl('a/b/c/d.md')).toBe('a/b/c/d.md');
    });
  });

  describe('urlToPath', () => {
    it('decodes a simple URL path', () => {
      expect(urlToPath('hello.md')).toBe('hello.md');
    });

    it('decodes percent-encoded characters', () => {
      expect(urlToPath('folder/my%20note.md')).toBe('folder/my note.md');
    });

    it('roundtrips with pathToUrl', () => {
      const paths = ['hello.md', 'folder/sub/note.md', 'folder/my note.md', 'a/b/C#.md'];
      for (const path of paths) {
        expect(urlToPath(pathToUrl(path))).toBe(path);
      }
    });
  });

  describe('navigateToPath', () => {
    it('updates currentPath to the given path', () => {
      navigateToPath('hello.md');
      expect(getCurrentPath()).toBe('hello.md');
    });

    it('pushes a history entry with /notes/ prefix', () => {
      navigateToPath('hello.md');
      expect(window.location.pathname).toBe('/notes/hello.md');
    });

    it('pushes nested paths with /notes/ prefix', () => {
      navigateToPath('folder/note.md');
      expect(window.location.pathname).toBe('/notes/folder/note.md');
    });

    it('handles null path (navigate to root)', () => {
      navigateToPath('hello.md');
      navigateToPath(null);
      expect(getCurrentPath()).toBeNull();
      expect(window.location.pathname).toBe('/');
    });

    it('skips pushState if URL already matches target', () => {
      // Set up initial state
      window.history.replaceState({}, '', '/notes/test.md');
      resetStore(); // Reset so router re-parses on next navigate
      navigateToPath('test.md');
      // Should update currentPath without pushing a new history entry
      expect(getCurrentPath()).toBe('test.md');
    });

    it('encodes special characters in URL', () => {
      navigateToPath('folder/my note.md');
      expect(window.location.pathname).toBe('/notes/folder/my%20note.md');
    });
  });

  describe('replacePath', () => {
    it('replaces current history entry with note path', () => {
      window.history.replaceState({}, '', '/');
      replacePath('hello.md');
      expect(getCurrentPath()).toBe('hello.md');
      expect(window.location.pathname).toBe('/notes/hello.md');
    });

    it('replaces with root when path is null', () => {
      replacePath(null);
      expect(getCurrentPath()).toBeNull();
      expect(window.location.pathname).toBe('/');
    });
  });

  describe('navigateToRoot', () => {
    it('navigates to root URL', () => {
      navigateToPath('test.md');
      navigateToRoot();
      expect(getCurrentPath()).toBeNull();
      expect(window.location.pathname).toBe('/');
    });
  });

  describe('navigateToTrash', () => {
    it('navigates to /trash URL', () => {
      navigateToTrash();
      expect(getCurrentPath()).toBeNull();
      expect(getCurrentView()).toBe('trash');
      expect(window.location.pathname).toBe('/trash');
    });

    it('skips pushState if already at trash view', () => {
      navigateToTrash();
      const initialLength = window.history.length;
      navigateToTrash(); // Should be no-op
      expect(getCurrentView()).toBe('trash');
      // History length should not increase
      expect(window.history.length).toBe(initialLength);
    });

    it('clears currentPath when navigating to trash', () => {
      navigateToPath('test.md');
      expect(getCurrentPath()).toBe('test.md');
      navigateToTrash();
      expect(getCurrentPath()).toBeNull();
    });
  });

  describe('navigateToNotes', () => {
    it('navigates to root URL from trash view', () => {
      navigateToTrash();
      expect(getCurrentView()).toBe('trash');
      navigateToNotes();
      expect(getCurrentView()).toBe('notes');
      expect(window.location.pathname).toBe('/');
    });
  });

  describe('initRouter', () => {
    it('parses the current URL and sets currentPath', () => {
      window.history.replaceState({}, '', '/notes/deep/note.md');
      initRouter();
      expect(getCurrentPath()).toBe('deep/note.md');
      expect(isRouterInitialized()).toBe(true);
    });

    it('sets currentPath to null for root URL', () => {
      window.history.replaceState({}, '', '/');
      initRouter();
      expect(getCurrentPath()).toBeNull();
    });

    it('parses /trash URL and sets view to trash', () => {
      window.history.replaceState({}, '', '/trash');
      initRouter();
      expect(getCurrentPath()).toBeNull();
      expect(getCurrentView()).toBe('trash');
      destroyRouter();
      resetStore();
    });

    it('does not re-initialize if already initialized', () => {
      window.history.replaceState({}, '', '/notes/test.md');
      initRouter();
      const path1 = getCurrentPath();
      initRouter(); // Should be a no-op
      expect(getCurrentPath()).toBe(path1);
    });

    it('listens for popstate events', () => {
      initRouter();
      let receivedPath: string | null = 'initial';
      onPopstate((path) => {
        receivedPath = path;
      });
      // Simulate browser back/forward
      window.history.pushState({}, '', '/notes/other.md');
      window.dispatchEvent(new PopStateEvent('popstate'));
      expect(receivedPath).toBe('other.md');
    });

    it('popstate returns null for root URL', () => {
      initRouter();
      let receivedPath: string | null = 'initial';
      onPopstate((path) => {
        receivedPath = path;
      });
      window.history.pushState({}, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate'));
      expect(receivedPath).toBeNull();
    });

    it('popstate updates view when navigating to /trash', () => {
      initRouter();
      window.history.pushState({}, '', '/trash');
      window.dispatchEvent(new PopStateEvent('popstate'));
      expect(getCurrentView()).toBe('trash');
      expect(getCurrentPath()).toBeNull();
    });

    it('popstate updates view when navigating from /trash to /notes', () => {
      window.history.replaceState({}, '', '/trash');
      initRouter();
      expect(getCurrentView()).toBe('trash');
      window.history.pushState({}, '', '/notes/test.md');
      window.dispatchEvent(new PopStateEvent('popstate'));
      expect(getCurrentView()).toBe('notes');
      expect(getCurrentPath()).toBe('test.md');
    });
  });

  describe('destroyRouter', () => {
    it('removes popstate listener', () => {
      initRouter();
      let called = false;
      onPopstate(() => {
        called = true;
      });
      destroyRouter();
      window.dispatchEvent(new PopStateEvent('popstate'));
      expect(called).toBe(false);
    });

    it('sets initialized to false', () => {
      initRouter();
      destroyRouter();
      expect(isRouterInitialized()).toBe(false);
    });
  });

  describe('scroll position preservation', () => {
    it('saves and retrieves scroll positions', () => {
      saveScrollPosition('a.md', 150);
      expect(getScrollPosition('a.md')).toBe(150);
    });

    it('returns undefined for unsaved positions', () => {
      expect(getScrollPosition('unknown.md')).toBeUndefined();
    });

    it('overwrites previous position', () => {
      saveScrollPosition('a.md', 100);
      saveScrollPosition('a.md', 200);
      expect(getScrollPosition('a.md')).toBe(200);
    });

    it('clears a specific scroll position', () => {
      saveScrollPosition('a.md', 100);
      clearScrollPosition('a.md');
      expect(getScrollPosition('a.md')).toBeUndefined();
    });

    it('clears all scroll positions on resetStore', () => {
      saveScrollPosition('a.md', 100);
      saveScrollPosition('b.md', 200);
      resetStore();
      expect(getScrollPosition('a.md')).toBeUndefined();
      expect(getScrollPosition('b.md')).toBeUndefined();
    });

  });

  describe('cursor position preservation', () => {
    it('saves and retrieves cursor positions', () => {
      saveCursorPosition('a.md', 42);
      expect(getCursorPosition('a.md')).toBe(42);
    });

    it('returns undefined for unsaved positions', () => {
      expect(getCursorPosition('unknown.md')).toBeUndefined();
    });

    it('overwrites previous position', () => {
      saveCursorPosition('a.md', 10);
      saveCursorPosition('a.md', 20);
      expect(getCursorPosition('a.md')).toBe(20);
    });

    it('clears a specific cursor position', () => {
      saveCursorPosition('a.md', 10);
      clearCursorPosition('a.md');
      expect(getCursorPosition('a.md')).toBeUndefined();
    });

    it('clears all cursor positions on resetStore', () => {
      saveCursorPosition('a.md', 10);
      saveCursorPosition('b.md', 20);
      resetStore();
      expect(getCursorPosition('a.md')).toBeUndefined();
      expect(getCursorPosition('b.md')).toBeUndefined();
    });

    it('independent from scroll positions', () => {
      saveScrollPosition('a.md', 500);
      saveCursorPosition('a.md', 42);
      clearScrollPosition('a.md');
      // Cursor position should still exist after scroll position cleared
      expect(getCursorPosition('a.md')).toBe(42);
    });

    it('saves cursor position before switching notes (P1-001 pattern)', () => {
      // Simulate: user on note A with cursor at 50, switches to note B
      saveCursorPosition('note-a.md', 50);
      // After switch, note A's cursor position should still be retrievable
      expect(getCursorPosition('note-a.md')).toBe(50);
      // Note B has no saved cursor yet
      expect(getCursorPosition('note-b.md')).toBeUndefined();
      // Saving cursor for note B should not affect note A
      saveCursorPosition('note-b.md', 100);
      expect(getCursorPosition('note-a.md')).toBe(50);
      expect(getCursorPosition('note-b.md')).toBe(100);
    });

    it('updates cursor position on content change without scrolling (P1-002 pattern)', () => {
      // Simulate: user types without scrolling, cursor moves from 10 to 20 to 30
      saveCursorPosition('note.md', 10);
      expect(getCursorPosition('note.md')).toBe(10);
      saveCursorPosition('note.md', 20);
      expect(getCursorPosition('note.md')).toBe(20);
      saveCursorPosition('note.md', 30);
      expect(getCursorPosition('note.md')).toBe(30);
      // Latest position is preserved even without scroll events
    });
  });

  describe('popstate callback', () => {
    it('receives the new path on popstate', () => {
      initRouter();
      let receivedPath: string | null = null;
      onPopstate((path) => {
        receivedPath = path;
      });
      window.history.pushState({}, '', '/notes/test.md');
      window.dispatchEvent(new PopStateEvent('popstate'));
      expect(receivedPath).toBe('test.md');
      expect(getCurrentPath()).toBe('test.md');
    });

    it('receives null when navigating to root', () => {
      initRouter();
      let receivedPath: string | null = 'not-null';
      onPopstate((path) => {
        receivedPath = path;
      });
      window.history.pushState({}, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate'));
      expect(receivedPath).toBeNull();
      expect(getCurrentPath()).toBeNull();
    });
  });

  describe('resetStore', () => {
    it('resets all state including cursor positions', () => {
      navigateToPath('test.md');
      saveScrollPosition('a.md', 100);
      saveCursorPosition('a.md', 42);
      resetStore();
      expect(getCurrentPath()).toBeNull();
      expect(getCurrentView()).toBe('notes');
      expect(isRouterInitialized()).toBe(false);
      expect(getScrollPosition('a.md')).toBeUndefined();
      expect(getCursorPosition('a.md')).toBeUndefined();
    });
  });

  describe('deep link URL parsing', () => {
    it('parses /notes/folder/note.md correctly', () => {
      window.history.replaceState({}, '', '/notes/folder/note.md');
      initRouter();
      expect(getCurrentPath()).toBe('folder/note.md');
      destroyRouter();
      resetStore();
    });

    it('parses /notes/note.md correctly', () => {
      window.history.replaceState({}, '', '/notes/note.md');
      initRouter();
      expect(getCurrentPath()).toBe('note.md');
      destroyRouter();
      resetStore();
    });

    it('parses /notes/a/b/c/d.md (deeply nested) correctly', () => {
      window.history.replaceState({}, '', '/notes/a/b/c/d.md');
      initRouter();
      expect(getCurrentPath()).toBe('a/b/c/d.md');
      destroyRouter();
      resetStore();
    });

    it('returns null for root path /', () => {
      window.history.replaceState({}, '', '/');
      initRouter();
      expect(getCurrentPath()).toBeNull();
      destroyRouter();
      resetStore();
    });

    it('returns null for unknown paths like /about', () => {
      window.history.replaceState({}, '', '/about');
      initRouter();
      expect(getCurrentPath()).toBeNull();
      destroyRouter();
      resetStore();
    });

    it('decodes percent-encoded paths', () => {
      window.history.replaceState({}, '', '/notes/folder/my%20note.md');
      initRouter();
      expect(getCurrentPath()).toBe('folder/my note.md');
      destroyRouter();
      resetStore();
    });

    it('handles root /notes/ path as null', () => {
      // /notes/ without anything after should be treated as root
      window.history.replaceState({}, '', '/notes/');
      initRouter();
      // The regex requires at least one char after /notes/, so /notes/ should return null
      expect(getCurrentPath()).toBeNull();
      destroyRouter();
      resetStore();
    });
  });

  describe('enforceMaxSize - unbounded Map growth prevention (P2-008)', () => {
    it('evicts oldest scroll positions when exceeding MAX_SAVED_POSITIONS', () => {
      // Save 101 scroll positions — first one should be evicted
      for (let i = 0; i < 101; i++) {
        saveScrollPosition(`note-${i}.md`, i * 100);
      }
      // The oldest entry (note-0.md) should have been evicted
      expect(getScrollPosition('note-0.md')).toBeUndefined();
      // The most recent entries should still exist
      expect(getScrollPosition('note-100.md')).toBe(10000);
      expect(getScrollPosition('note-99.md')).toBe(9900);
    });

    it('evicts oldest cursor positions when exceeding MAX_SAVED_POSITIONS', () => {
      // Save 101 cursor positions — first one should be evicted
      for (let i = 0; i < 101; i++) {
        saveCursorPosition(`note-${i}.md`, i * 10);
      }
      // The oldest entry (note-0.md) should have been evicted
      expect(getCursorPosition('note-0.md')).toBeUndefined();
      // The most recent entries should still exist
      expect(getCursorPosition('note-100.md')).toBe(1000);
      expect(getCursorPosition('note-99.md')).toBe(990);
    });

    it('keeps Maps at exactly MAX_SAVED_POSITIONS after eviction', () => {
      for (let i = 0; i < 150; i++) {
        saveScrollPosition(`note-${i}.md`, i);
      }
      // After 150 inserts with max 100, only the last 100 should remain
      expect(getScrollPosition('note-49.md')).toBeUndefined();
      expect(getScrollPosition('note-50.md')).toBe(50);
    });
  });

  describe('navigateToDatabase', () => {
    it('navigates to /databases/:path URL', () => {
      navigateToDatabase('my-tracker');
      expect(getCurrentView()).toBe('database');
      expect(getCurrentDatabasePath()).toBe('my-tracker');
      expect(getCurrentPath()).toBeNull();
      expect(window.location.pathname).toBe('/databases/my-tracker');
    });

    it('sets database view and clears current path', () => {
      navigateToPath('notes/test.md');
      expect(getCurrentPath()).toBe('notes/test.md');
      expect(getCurrentView()).toBe('notes');

      navigateToDatabase('project-xyz');
      expect(getCurrentView()).toBe('database');
      expect(getCurrentDatabasePath()).toBe('project-xyz');
      expect(getCurrentPath()).toBeNull();
    });

    it('skips pushState if already at the same database', () => {
      navigateToDatabase('same-tracker');
      const initialLength = window.history.length;
      navigateToDatabase('same-tracker'); // Should be a no-op
      expect(getCurrentDatabasePath()).toBe('same-tracker');
      // History length should not increase
      expect(window.history.length).toBe(initialLength);
    });

    it('encodes special characters per path segment (but not slashes)', () => {
      navigateToDatabase('my tracker');
      expect(window.location.pathname).toBe('/databases/my%20tracker');
    });

    it('handles multi-segment database paths without encoding slashes', () => {
      navigateToDatabase('projects/tracker');
      expect(window.location.pathname).toBe('/databases/projects/tracker');
    });
  });

  describe('database route parsing', () => {
    it('parses /databases/:path URL correctly', () => {
      window.history.replaceState({}, '', '/databases/my-tracker');
      initRouter();
      expect(getCurrentView()).toBe('database');
      expect(getCurrentDatabasePath()).toBe('my-tracker');
      expect(getCurrentPath()).toBeNull();
      destroyRouter();
      resetStore();
    });

    it('parses multi-segment /databases/:path URL correctly', () => {
      window.history.replaceState({}, '', '/databases/projects/tracker');
      initRouter();
      expect(getCurrentView()).toBe('database');
      expect(getCurrentDatabasePath()).toBe('projects/tracker');
      expect(getCurrentPath()).toBeNull();
      destroyRouter();
      resetStore();
    });

    it('popstate updates view when navigating to /databases/:path', () => {
      initRouter();
      window.history.pushState({}, '', '/databases/project-x');
      window.dispatchEvent(new PopStateEvent('popstate'));
      expect(getCurrentView()).toBe('database');
      expect(getCurrentDatabasePath()).toBe('project-x');
      expect(getCurrentPath()).toBeNull();
      destroyRouter();
      resetStore();
    });

    it('popstate updates view when navigating from /databases to /notes', () => {
      window.history.replaceState({}, '', '/databases/tracker-1');
      initRouter();
      expect(getCurrentView()).toBe('database');
      window.history.pushState({}, '', '/notes/test.md');
      window.dispatchEvent(new PopStateEvent('popstate'));
      expect(getCurrentView()).toBe('notes');
      expect(getCurrentDatabasePath()).toBeNull();
      expect(getCurrentPath()).toBe('test.md');
      destroyRouter();
      resetStore();
    });
  });

  describe('navigateToWhiteboard', () => {
    it('navigates to /whiteboards/:path keeping the .whiteboard extension', () => {
      navigateToWhiteboard('ideas.whiteboard');
      expect(getCurrentView()).toBe('whiteboard');
      expect(getCurrentWhiteboardPath()).toBe('ideas.whiteboard');
      expect(getCurrentPath()).toBeNull();
      expect(window.location.pathname).toBe('/whiteboards/ideas.whiteboard');
    });

    it('clears database path and current note path', () => {
      navigateToDatabase('tracker');
      navigateToWhiteboard('projects/board.whiteboard');
      expect(getCurrentView()).toBe('whiteboard');
      expect(getCurrentDatabasePath()).toBeNull();
      expect(window.location.pathname).toBe('/whiteboards/projects/board.whiteboard');
    });

    it('skips pushState if already at the same whiteboard', () => {
      navigateToWhiteboard('same.whiteboard');
      const initialLength = window.history.length;
      navigateToWhiteboard('same.whiteboard');
      expect(window.history.length).toBe(initialLength);
    });

    it('encodes special characters per segment but not slashes', () => {
      navigateToWhiteboard('my notes/my board.whiteboard');
      expect(window.location.pathname).toBe('/whiteboards/my%20notes/my%20board.whiteboard');
    });
  });

  describe('whiteboard route parsing', () => {
    it('parses /whiteboards/:path on init', () => {
      window.history.replaceState({}, '', '/whiteboards/projects/board.whiteboard');
      initRouter();
      expect(getCurrentView()).toBe('whiteboard');
      expect(getCurrentWhiteboardPath()).toBe('projects/board.whiteboard');
      expect(getCurrentPath()).toBeNull();
      destroyRouter();
      resetStore();
    });

    it('popstate updates view when navigating to /whiteboards/:path', () => {
      initRouter();
      window.history.pushState({}, '', '/whiteboards/x.whiteboard');
      window.dispatchEvent(new PopStateEvent('popstate'));
      expect(getCurrentView()).toBe('whiteboard');
      expect(getCurrentWhiteboardPath()).toBe('x.whiteboard');
      destroyRouter();
      resetStore();
    });
  });

  describe('navigateToDiagram', () => {
    it('navigates to /diagrams/:path keeping the .diagram extension', () => {
      navigateToDiagram('flow.diagram');
      expect(getCurrentView()).toBe('diagram');
      expect(getCurrentDiagramPath()).toBe('flow.diagram');
      expect(getCurrentPath()).toBeNull();
      expect(window.location.pathname).toBe('/diagrams/flow.diagram');
    });

    it('clears whiteboard, database and note paths', () => {
      navigateToWhiteboard('b.whiteboard');
      navigateToDatabase('tracker');
      navigateToDiagram('projects/flow.diagram');
      expect(getCurrentView()).toBe('diagram');
      expect(getCurrentWhiteboardPath()).toBeNull();
      expect(getCurrentDatabasePath()).toBeNull();
      expect(window.location.pathname).toBe('/diagrams/projects/flow.diagram');
    });

    it('skips pushState if already at the same diagram', () => {
      navigateToDiagram('same.diagram');
      const initialLength = window.history.length;
      navigateToDiagram('same.diagram');
      expect(window.history.length).toBe(initialLength);
    });

    it('encodes special characters per segment but not slashes', () => {
      navigateToDiagram('my notes/my flow.diagram');
      expect(window.location.pathname).toBe('/diagrams/my%20notes/my%20flow.diagram');
    });
  });

  describe('diagram route parsing', () => {
    it('parses /diagrams/:path on init', () => {
      window.history.replaceState({}, '', '/diagrams/projects/flow.diagram');
      initRouter();
      expect(getCurrentView()).toBe('diagram');
      expect(getCurrentDiagramPath()).toBe('projects/flow.diagram');
      expect(getCurrentPath()).toBeNull();
      destroyRouter();
      resetStore();
    });

    it('popstate updates view when navigating to /diagrams/:path', () => {
      initRouter();
      window.history.pushState({}, '', '/diagrams/x.diagram');
      window.dispatchEvent(new PopStateEvent('popstate'));
      expect(getCurrentView()).toBe('diagram');
      expect(getCurrentDiagramPath()).toBe('x.diagram');
      destroyRouter();
      resetStore();
    });
  });
});
