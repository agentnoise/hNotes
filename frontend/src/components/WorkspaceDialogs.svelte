<script lang="ts">
  /**
   * WorkspaceDialogs — the windows that can be asked for from anywhere:
   * Settings (in Notebook it is on the pages
   * instead), new note or folder, and the import progress. Mounted once by
   * App.svelte, so they work whichever layout is on and whether or not the
   * file tree is showing.
   */
  import { onMount } from 'svelte';
  import {
    getIsOpen as getCreateModalOpen,
    getType as getCreateModalType,
    getParentPath as getCreateModalParent,
    getSelectedTemplate as getCreateModalSelectedTemplate,
    setSelectedTemplate as setCreateModalSelectedTemplate,
    getNoteSubtype as getCreateModalNoteSubtype,
    setNoteSubtype as setCreateModalNoteSubtype,
    closeCreateItemModal,
    confirmCreateItem,
  } from '@stores/createItemModal.svelte';
  import CreateItemModal from '@components/CreateItemModal.svelte';
  import SettingsModal from '@components/SettingsModal.svelte';
  import ImportModal from '@components/ImportModal.svelte';
  import {
    registerSection,
    resetStore as resetSettingsStore,
    getOpenSettingsRequest,
    closeSettings,
  } from '@stores/settings.svelte';
  import { isBookOpen } from '@stores/notebook.svelte';
  import Palette from 'lucide-svelte/icons/palette';
  import Pencil from 'lucide-svelte/icons/pencil';
  import Sun from 'lucide-svelte/icons/sun';
  import Lock from 'lucide-svelte/icons/lock';
  import Key from 'lucide-svelte/icons/key';
  import Puzzle from 'lucide-svelte/icons/puzzle';
  import GitBranch from 'lucide-svelte/icons/git-branch';
  import Folder from 'lucide-svelte/icons/folder';
  import Folders from 'lucide-svelte/icons/folders';
  import Bot from 'lucide-svelte/icons/bot';
  import Sparkles from 'lucide-svelte/icons/sparkles';
  import Info from 'lucide-svelte/icons/info';
  import CalendarPlus from 'lucide-svelte/icons/calendar-plus';
  import Scissors from 'lucide-svelte/icons/scissors';

  // Register settings sections on mount
  onMount(() => {
    resetSettingsStore();
    registerSection({
      id: 'appearance',
      label: 'Appearance',
      about: 'Layout, light or dark, themes',
      icon: Palette,
      component: () => import('@components/AppearanceSection.svelte'),
    });
    registerSection({
      id: 'folders',
      label: 'Folders and tabs',
      about: 'Order, tabs, colors and pictures',
      icon: Folders,
      notebookOnly: true,
      component: () => import('@components/notebook/FoldersSection.svelte'),
    });
    registerSection({
      id: 'editor',
      label: 'Editor',
      about: 'Large first letter, titles, details for new notes',
      icon: Pencil,
      component: () => import('@components/EditorSection.svelte'),
    });
    registerSection({
      id: 'today',
      label: 'Today',
      about: 'What the Today page gathers',
      icon: Sun,
      component: () => import('@components/TodaySection.svelte'),
    });
    registerSection({
      id: 'security',
      label: 'Security',
      about: 'PIN or password, this device',
      icon: Lock,
      component: () => import('@components/SecuritySection.svelte'),
    });
    registerSection({
      id: 'api-keys',
      label: 'API Keys',
      about: 'Let other apps read and write notes',
      icon: Key,
      component: () => import('@components/ApiKeysSection.svelte'),
    });
    registerSection({
      id: 'plugins',
      label: 'Plugins',
      about: 'Add, update and turn off plugins',
      icon: Puzzle,
      component: () => import('@components/PluginsSection.svelte'),
    });
    registerSection({
      id: 'workspaces',
      label: 'Workspaces',
      about: 'Your notebooks and where they are kept',
      icon: Folder,
      component: () => import('@components/WorkspaceSection.svelte'),
    });
    registerSection({
      id: 'git',
      label: 'Sync / Git',
      about: 'Backup and earlier versions',
      icon: GitBranch,
      component: () => import('@components/GitSection.svelte'),
    });
    registerSection({
      id: 'ai',
      label: 'AI',
      about: 'The model behind the chat',
      icon: Bot,
      component: () => import('@components/AiSection.svelte'),
    });
    registerSection({
      id: 'ai-actions',
      label: 'AI Actions',
      about: 'What the chat offers to do',
      icon: Sparkles,
      component: () => import('@components/AiActionsSection.svelte'),
    });
    registerSection({
      id: 'daily-notes',
      label: 'Daily Notes',
      about: 'Folder, names and tidying up',
      icon: CalendarPlus,
      component: () => import('@components/DailyNotesSection.svelte'),
    });
    registerSection({
      id: 'web-clipper',
      label: 'Web Clipper',
      about: 'Saving web pages from the browser',
      icon: Scissors,
      component: () => import('@components/WebClipperSection.svelte'),
    });
    registerSection({
      id: 'about',
      label: 'About',
      about: 'Versions',
      icon: Info,
      component: () => import('@components/AboutSection.svelte'),
    });
  });
</script>

<CreateItemModal
  isOpen={getCreateModalOpen()}
  type={getCreateModalType()}
  noteSubtype={getCreateModalNoteSubtype()}
  setNoteSubtype={setCreateModalNoteSubtype}
  parentPath={getCreateModalParent()}
  selectedTemplate={getCreateModalSelectedTemplate()}
  onTemplateSelect={setCreateModalSelectedTemplate}
  onCreate={(name) => confirmCreateItem(name)}
  onCancel={closeCreateItemModal}
/>

<SettingsModal isOpen={getOpenSettingsRequest() !== null && !isBookOpen()} onClose={closeSettings} />
<ImportModal />
