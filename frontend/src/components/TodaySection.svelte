<script lang="ts">
  /**
   * Settings → Today: which folders feed the Today page's "Active projects"
   * and "Currently reading" sections (empty = automatic: the first default
   * folder that exists), and where its Open tasks come from. Saved per
   * workspace (`today` config doc).
   */
  import FolderListInput from '@components/FolderListInput.svelte';
  import {
    getProjectsFolderSetting,
    getReadingFolderSetting,
    setProjectsFolder,
    setReadingFolder,
    resolveProjectsFolder,
    resolveReadingFolder,
    DEFAULT_PROJECTS_FOLDERS,
    DEFAULT_READING_FOLDERS,
    getTaskFolders,
    getSkipTaskFolders,
    getSkipArchivedTasks,
    setTaskFolders,
    setSkipTaskFolders,
    setSkipArchivedTasks,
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

  <h4 class="sub-heading">Open tasks</h4>
  <p class="pref-helper">
    Checkboxes in notes and open rows of task databases. Choose where they come
    from; a folder includes everything inside it.
  </p>

  <div class="pref-field pref-field--list">
    <span class="pref-label">Only from</span>
    <FolderListInput
      folders={getTaskFolders()}
      onChange={setTaskFolders}
      label="Add a folder to take tasks from"
      placeholder="e.g. Projects/Active"
    />
    <span class="pref-note">
      {getTaskFolders().length ? 'Only tasks inside these folders.' : 'Empty: the whole workspace.'}
    </span>
  </div>

  <div class="pref-field pref-field--list">
    <span class="pref-label">Leave out</span>
    <FolderListInput
      folders={getSkipTaskFolders()}
      onChange={setSkipTaskFolders}
      label="Add a folder to leave out"
      placeholder="e.g. Projects/Potential Projects"
    />
    <span class="pref-note">Tasks inside these folders never show.</span>
  </div>

  <label class="pref-check">
    <input type="checkbox" checked={getSkipArchivedTasks()} onchange={(e) => setSkipArchivedTasks(e.currentTarget.checked)} />
    Leave out folders named <code>Archived</code>, at any depth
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

  .sub-heading {
    margin: 28px 0 6px;
    font-size: 13px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--color-text-secondary);
  }

  .pref-check {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-left: 146px;
    font-size: 13px;
    color: var(--color-text-primary);
  }

  .pref-field--list {
    align-items: start;
  }
  .pref-field--list .pref-label {
    padding-top: 8px;
  }

  .pref-note {
    grid-column: 2;
    font-size: 12px;
    color: var(--color-text-tertiary);
  }
</style>
