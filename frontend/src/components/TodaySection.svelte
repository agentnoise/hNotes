<script lang="ts">
  /**
   * Settings → Today: which folders feed the Today page's "Active projects"
   * and "Currently reading" sections. Saved per workspace (`today` config
   * doc). Empty = automatic (the first default folder that exists).
   */
  import {
    getProjectsFolderSetting,
    getReadingFolderSetting,
    setProjectsFolder,
    setReadingFolder,
    resolveProjectsFolder,
    resolveReadingFolder,
    DEFAULT_PROJECTS_FOLDERS,
    DEFAULT_READING_FOLDERS,
  } from '@stores/todayPrefs.svelte';
  import { getTree } from '@stores/fileTree.svelte';

  const projects = $derived(getProjectsFolderSetting());
  const reading = $derived(getReadingFolderSetting());
  const resolvedProjects = $derived.by(() => {
    void getTree();
    return resolveProjectsFolder();
  });
  const resolvedReading = $derived.by(() => {
    void getTree();
    return resolveReadingFolder();
  });

  const autoNote = (resolved: string | null, defaults: string[]): string =>
    resolved ? `Automatic: using ${resolved}` : `Automatic: none of ${defaults.join(', ')} exists`;
</script>

<div class="today-section">
  <h3 class="section-heading">Today</h3>
  <p class="pref-helper">
    The Today page opens when hnotes starts. It shows today's note, pinned items,
    open tasks and recent changes, plus the two folders below.
  </p>

  <label class="pref-field">
    <span class="pref-label">Projects folder</span>
    <input
      class="form-input"
      value={projects}
      placeholder={DEFAULT_PROJECTS_FOLDERS[0]}
      onchange={(e) => setProjectsFolder(e.currentTarget.value)}
    />
    <span class="pref-note">
      Each subfolder is a project. {projects ? '' : autoNote(resolvedProjects, DEFAULT_PROJECTS_FOLDERS)}
    </span>
  </label>

  <label class="pref-field">
    <span class="pref-label">Reading folder</span>
    <input
      class="form-input"
      value={reading}
      placeholder={DEFAULT_READING_FOLDERS[0]}
      onchange={(e) => setReadingFolder(e.currentTarget.value)}
    />
    <span class="pref-note">
      Its recently changed notes show as "Currently reading". {reading ? '' : autoNote(resolvedReading, DEFAULT_READING_FOLDERS)}
    </span>
  </label>
</div>

<style>
  .section-heading {
    font-family: var(--font-disp);
    font-size: 22px;
    font-weight: 600;
    color: var(--color-text-heading);
    margin: 0 0 12px;
  }

  .pref-helper {
    margin: 0 0 20px;
    font-size: 13px;
    line-height: 1.5;
    color: var(--color-text-secondary);
  }

  .pref-field {
    display: grid;
    grid-template-columns: 130px 1fr;
    gap: 6px 16px;
    align-items: center;
    margin-bottom: 18px;
  }

  .pref-label {
    font-size: 13px;
    font-weight: 600;
    color: var(--color-text-primary);
  }

  .pref-note {
    grid-column: 2;
    font-size: 12px;
    color: var(--color-text-tertiary);
  }
</style>
