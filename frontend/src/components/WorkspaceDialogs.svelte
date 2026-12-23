<script lang="ts">
  /**
   * WorkspaceDialogs — the windows that can be asked for from anywhere:
   * Settings, new note or folder, and the import progress. Mounted once by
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
    consumeOpenSettingsRequest,
  } from '@stores/settings.svelte';
  import Palette from 'lucide-svelte/icons/palette';
  import Pencil from 'lucide-svelte/icons/pencil';
  import Sun from 'lucide-svelte/icons/sun';
  import Lock from 'lucide-svelte/icons/lock';
  import Key from 'lucide-svelte/icons/key';
  import Puzzle from 'lucide-svelte/icons/puzzle';
  import GitBranch from 'lucide-svelte/icons/git-branch';
  import Folder from 'lucide-svelte/icons/folder';
  import Bot from 'lucide-svelte/icons/bot';
  import Sparkles from 'lucide-svelte/icons/sparkles';
  import Info from 'lucide-svelte/icons/info';
  import CalendarPlus from 'lucide-svelte/icons/calendar-plus';
  import Scissors from 'lucide-svelte/icons/scissors';

  let settingsModalOpen = $state(false);

  // Register settings sections on mount
  onMount(() => {
    resetSettingsStore();
    registerSection({
      id: 'appearance',
      label: 'Appearance',
      icon: Palette,
      component: () => import('@components/AppearanceSection.svelte'),
    });
    registerSection({
      id: 'editor',
      label: 'Editor',
      icon: Pencil,
      component: () => import('@components/EditorSection.svelte'),
    });
    registerSection({
      id: 'today',
      label: 'Today',
      icon: Sun,
      component: () => import('@components/TodaySection.svelte'),
    });
    registerSection({
      id: 'security',
      label: 'Security',
      icon: Lock,
      component: () => import('@components/SecuritySection.svelte'),
    });
    registerSection({
      id: 'api-keys',
      label: 'API Keys',
      icon: Key,
      component: () => import('@components/ApiKeysSection.svelte'),
    });
    registerSection({
      id: 'plugins',
      label: 'Plugins',
      icon: Puzzle,
      component: () => import('@components/PluginsSection.svelte'),
    });
    registerSection({
      id: 'workspaces',
      label: 'Workspaces',
      icon: Folder,
      component: () => import('@components/WorkspaceSection.svelte'),
    });
    registerSection({
      id: 'git',
      label: 'Sync / Git',
      icon: GitBranch,
      component: () => import('@components/GitSection.svelte'),
    });
    registerSection({
      id: 'ai',
      label: 'AI',
      icon: Bot,
      component: () => import('@components/AiSection.svelte'),
    });
    registerSection({
      id: 'ai-actions',
      label: 'AI Actions',
      icon: Sparkles,
      component: () => import('@components/AiActionsSection.svelte'),
    });
    registerSection({
      id: 'daily-notes',
      label: 'Daily Notes',
      icon: CalendarPlus,
      component: () => import('@components/DailyNotesSection.svelte'),
    });
    registerSection({
      id: 'web-clipper',
      label: 'Web Clipper',
      icon: Scissors,
      component: () => import('@components/WebClipperSection.svelte'),
    });
    registerSection({
      id: 'about',
      label: 'About',
      icon: Info,
      component: () => import('@components/AboutSection.svelte'),
    });
  });

  // Watch for open-settings requests from other components (e.g., WorkspaceSwitcher)
  $effect(() => {
    const request = getOpenSettingsRequest();
    if (request) {
      consumeOpenSettingsRequest();
      settingsModalOpen = true;
    }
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

<SettingsModal isOpen={settingsModalOpen} onClose={() => (settingsModalOpen = false)} />
<ImportModal />
