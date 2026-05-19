<script lang="ts">
  /**
   * EmojiPicker.svelte — A popover emoji picker for selecting custom file tree icons.
   *
   * Props:
   *  - currentIcon: the currently selected emoji (or null for default)
   *  - onSelect: callback when an emoji is chosen (null = remove icon)
   *  - onClose: callback when the picker should close
   */
  import { getEmojiSetSummaries, getFullEmojiSet, loadEmojiSets, refreshEmojiSets } from '@stores/emojiSets.svelte';
  import type { EmojiGroup, EmojiSet } from '@app-types/index';
  import { importFromFile, importFromUrl, checkIdConflict } from '@utils/emojiPackImport';
  import { createEmojiSet } from '@api/client';
  import { getCurrentRootPath } from '@stores/fileTree.svelte';
  import { showToast } from '@stores/toast.svelte';

  let { currentIcon = null as string | null, x, y, onSelect, onClose }: {
    currentIcon?: string | null;
    x: number;
    y: number;
    onSelect: (emoji: string | null) => void;
    onClose: () => void;
  } = $props();

  let pickerEl: HTMLDivElement | undefined = $state();

  let clampedX = $derived(() => {
    if (!pickerEl) return x;
    const vw = window.innerWidth;
    const w = pickerEl.offsetWidth || 320;
    return Math.min(x, vw - w - 8);
  });
  let clampedY = $derived(() => {
    if (!pickerEl) return y;
    const vh = window.innerHeight;
    const h = pickerEl.offsetHeight || 380;
    return Math.min(y, vh - h - 8);
  });

  let searchQuery = $state('');
  let activeSetId = $state('default');
  let activeSet = $state<EmojiSet | null>(null);
  let showImportPanel = $state(false);
  let showUrlInput = $state(false);
  let importUrl = $state('');
  let importing = $state(false);

  $effect(() => {
    loadEmojiSets();
  });

  $effect(() => {
    getFullEmojiSet(activeSetId).then((set) => {
      activeSet = set;
    });
  });

  let filteredGroups = $derived(() => {
    if (!activeSet) return [];
    if (!searchQuery.trim()) return activeSet.groups;
    const q = searchQuery.trim().toLowerCase();
    const isDefault = activeSetId === 'default';
    return activeSet.groups.map((group: EmojiGroup) => ({
      ...group,
      emoji: group.emoji.filter((e: string) => {
        if (isDefault) {
          const name = emojiNameMap[e] ?? '';
          return e.includes(q) || name.includes(q);
        }
        return e.includes(q);
      }),
    })).filter((group: EmojiGroup & { emoji: string[] }) => group.emoji.length > 0);
  });

  // Static emoji→name map for search. In v2 this could come from enriched emoji-set data.
  const emojiNameMap: Record<string, string> = {
    // Objects
    '📁': 'file folder', '📂': 'open folder', '📄': 'page', '📝': 'memo',
    '🎯': 'target', '💡': 'idea', '💼': 'briefcase', '📌': 'pin', '📎': 'paperclip',
    '🔗': 'link', '📑': 'bookmark tabs', '📜': 'scroll', '🔎': 'magnifying glass',
    '🗑️': 'wastebasket',
    '🔨': 'hammer', '🔧': 'wrench', '🔒': 'lock', '🔑': 'key', '🗝️': 'old key',
    '💾': 'floppy', '💻': 'laptop', '📱': 'phone', '📊': 'chart', '📈': 'trending',
    '🗓️': 'calendar', '📋': 'clipboard', '🗂️': 'card index', '📰': 'newspaper',
    '📕': 'book', '📗': 'green book', '📘': 'blue book', '📙': 'orange book',
    '📓': 'notebook', '📔': 'notebook decorated', '📒': 'ledger', '🔖': 'bookmark',
    '🏷️': 'label', '✏️': 'pencil', '🖊️': 'pen', '🖍️': 'crayon',
    '📐': 'triangular ruler', '📏': 'ruler', '✂️': 'scissors', '🗃️': 'card file',
    '📦': 'package', '📭': 'closed mailbox', '📪': 'closed mailbox lowered',
    '📮': 'postbox', '🛡️': 'shield', '⚒️': 'hammer and pick', '🛠️': 'hammer and wrench',
    '🪛': 'screwdriver', '💊': 'pill', '🩹': 'adhesive bandage',
    '🪞': 'mirror', '🪜': 'ladder', '🧯': 'fire extinguisher',
    // People
    '👤': 'person', '👥': 'people', '👨': 'man', '👩': 'woman', '👶': 'baby',
    '🧑': 'person', '🧑‍💻': 'technologist', '🧑‍🏫': 'teacher', '🧑‍⚕️': 'health worker',
    '🧑‍🔬': 'scientist', '🧑‍🎨': 'artist', '🧑‍🚀': 'astronaut', '🧑‍✈️': 'pilot',
    '🦸': 'superhero', '🦹': 'supervillain', '👼': 'angel', '🎅': 'santa', '🤶': 'mrs claus',
    '🧑‍🎄': 'merry christmas',
    '👍': 'thumbs up', '👎': 'thumbs down', '👏': 'clapping', '🤝': 'handshake',
    '✌️': 'victory', '🤞': 'crossed fingers', '👌': 'ok', '✊': 'fist', '👊': 'punch',
    '💪': 'flexed biceps', '🙌': 'raising hands', '🤲': 'palms up', '🫶': 'heart hands',
    '🤙': 'call me', '🤘': 'rock', '🤌': 'pinched fingers', '🤚': 'raised back of hand',
    '👋': 'wave', '✋': 'raised hand', '🖐️': 'spread hand',
    // Nature
    '🌱': 'seedling', '🌿': 'herb', '🍀': 'clover', '🌳': 'deciduous tree',
    '🌴': 'palm tree', '🌵': 'cactus', '🌾': 'sheaf of rice', '🌷': 'tulip',
    '🌹': 'rose', '🌻': 'sunflower', '🌸': 'cherry blossom', '🌺': 'hibiscus',
    '🪻': 'hyacinth', '🍁': 'maple leaf', '🍂': 'fallen leaf', '🍄': 'mushroom',
    '🪨': 'rock', '🌈': 'rainbow', '☀️': 'sun', '🌙': 'moon', '⭐': 'star',
    '🔥': 'fire', '💧': 'droplet', '❄️': 'snowflake', '🌊': 'wave',
    '🌧️': 'rain', '⛈️': 'thunderstorm', '🌩️': 'lightning', '🌫️': 'fog',
    '🏔️': 'mountain', '🌋': 'volcano', '🐝': 'bee', '🐞': 'ladybug',
    '🐛': 'bug', '🦋': 'butterfly', '🐌': 'snail',
    // Travel
    '🏠': 'house', '🏡': 'house garden', '🏢': 'office', '🏗️': 'construction',
    '⛪': 'church', '🕌': 'mosque', '🏰': 'castle', '🗽': 'statue of liberty',
    '🎡': 'ferris wheel', '🎢': 'roller coaster', '✈️': 'airplane', '🚀': 'rocket',
    '🚁': 'helicopter', '🚂': 'locomotive', '🚗': 'car', '🚕': 'taxi', '🚌': 'bus',
    '🚎': 'trolleybus', '🚲': 'bicycle', '🛵': 'motor scooter', '🏍️': 'motorcycle',
    '⛵': 'sailboat', '🗺️': 'world map', '🛫': 'airplane departure',
    '🧳': 'luggage', '⛺': 'tent', '🏞️': 'national park',
    '🏖️': 'beach', '🏝️': 'island', '🛳️': 'ship',
    // Food
    '🍎': 'red apple', '🍊': 'tangerine', '🍋': 'lemon', '🍌': 'banana',
    '🍉': 'watermelon', '🍇': 'grapes', '🍓': 'strawberry', '🫐': 'blueberries',
    '🍒': 'cherries', '🥑': 'avocado', '🥝': 'kiwi', '🥥': 'coconut',
    '🌶️': 'hot pepper', '🥕': 'carrot', '🥔': 'potato', '🌽': 'corn',
    '🥦': 'broccoli', '🧄': 'garlic', '🧅': 'onion', '🫒': 'olive', '🫑': 'bell pepper',
    '☕': 'coffee', '🍵': 'teacup', '🧃': 'juice box', '🥤': 'cup with straw',
    '🍷': 'wine', '🍺': 'beer', '🍽️': 'fork knife plate', '🥗': 'green salad',
    '🍕': 'pizza', '🍔': 'hamburger', '🌮': 'taco', '🍣': 'sushi',
    '🥐': 'croissant', '🥨': 'pretzel', '🧁': 'cupcake', '🍰': 'shortcake',
    '🍩': 'doughnut', '🍪': 'cookie', '🍫': 'chocolate',
    // Symbols
    '❤️': 'red heart', '🧡': 'orange heart', '💛': 'yellow heart', '💚': 'green heart',
    '💙': 'blue heart', '💜': 'purple heart', '🖤': 'black heart', '🤍': 'white heart',
    '🤎': 'brown heart', '💔': 'broken heart',
    '✅': 'check mark', '❌': 'cross mark', '⚠️': 'warning', '♻️': 'recycling',
    '🔴': 'red circle', '🟢': 'green circle', '🔵': 'blue circle',
    '🟡': 'yellow circle', '🟠': 'orange circle', '🟣': 'purple circle',
     '🏆': 'trophy', '🎖️': 'medal', '💯': 'hundred', '🔝': 'top',
    '➡️': 'right arrow', '⬅️': 'left arrow', '⬆️': 'up arrow', '⬇️': 'down arrow',
    '↔️': 'left right arrow', '↕️': 'up down arrow',
    '🔄': 'counterclockwise', '🔀': 'shuffle', '🔁': 'repeat', '🔂': 'repeat single',
    '🔃': 'clockwise', '🆗': 'ok', '🆕': 'new', '🆓': 'free',
    '🈳': 'vacant', '🈹': 'discount', '🈴': 'passing',
    '🔢': 'numbers', '🔤': 'abc', '🔠': 'capitals', '🔣': 'symbols', '💠': 'diamond dot',
    '🏁': 'checkered flag', '🚩': 'triangular flag', '⛳': 'golf',
    // Activities
    '⚽': 'soccer', '🏀': 'basketball', '🏈': 'football', '⚾': 'baseball',
    '🎾': 'tennis', '🏐': 'volleyball', '🎮': 'game', '🎲': 'dice',
    '🧩': 'puzzle', '🎨': 'art', '🎭': 'performing arts', '🎵': 'musical note',
    '🎶': 'notes', '🎤': 'microphone', '🎸': 'guitar', '🎹': 'piano', '🥁': 'drum',
    '🎬': 'clapper', '🏃': 'runner', '🧘': 'yoga',
    '🚴': 'biking', '🏄': 'surfing', '🤽': 'water polo', '⛹️': 'bouncing ball',
    '🏊': 'swimming', '🏏': 'cricket', '🏑': 'field hockey', '🏸': 'badminton',
    '🥊': 'boxing', '🤺': 'fencing', '⛷️': 'skiing', '🏕️': 'camping',
    '🎪': 'circus tent', '🎠': 'carousel',
    '🎇': 'sparkler', '🎆': 'fireworks', '🎣': 'fishing',
    // Animals
    '🐶': 'dog', '🐱': 'cat', '🐭': 'mouse', '🐹': 'hamster', '🐰': 'rabbit',
    '🦊': 'fox', '🐻': 'bear', '🐼': 'panda', '🐨': 'koala', '🐯': 'tiger',
    '🦁': 'lion', '🐮': 'cow', '🐷': 'pig', '🐸': 'frog', '🐵': 'monkey',
     '🐔': 'chicken', '🐧': 'penguin', '🐦': 'bird', '🦅': 'eagle',
    '🐘': 'elephant', '🦒': 'giraffe', '🐴': 'horse', '🐑': 'sheep', '🦄': 'unicorn',
    '🐢': 'turtle', '🦉': 'owl', '🐙': 'octopus', '🦈': 'shark',
    // Tech
    '🖥️': 'desktop', '⌨️': 'keyboard', '🖱️': 'mouse',
    '📷': 'camera', '🎥': 'movie camera', '📺': 'television',
    '📻': 'radio', '📡': 'satellite antenna', '🔌': 'plug', '🔋': 'battery',
    '💿': 'optical disc', '📀': 'dvd',
    '🔦': 'flashlight', '📟': 'pager', '🖨️': 'printer', '🕹️': 'joystick',
    '🧮': 'abacus', '🎙️': 'studio mic', '🔈': 'speaker low', '🔊': 'speaker loud',
    '🔇': 'muted speaker', '📶': 'signal bars',
    // Arrows
    '↗️': 'up right arrow', '↘️': 'down right arrow', '↙️': 'down left arrow',
    '↖️': 'up left arrow',
    '🔍': 'magnifying glass left',
    '▶️': 'play', '⏸️': 'pause', '⏹️': 'stop',
  };

  let summaries = $derived(getEmojiSetSummaries());
  let defaultSummary = $derived(summaries.find((s) => s.id === 'default'));
  let customSummaries = $derived(summaries.filter((s) => s.id !== 'default'));
  let fileInput: HTMLInputElement;

  function handleSelect(emoji: string) {
    onSelect(emoji);
  }

  function handleRemove() {
    onSelect(null);
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      if (showImportPanel || showUrlInput) {
        showImportPanel = false;
        showUrlInput = false;
        return;
      }
      onClose();
    }
  }

  function handleImportFileClick() {
    fileInput.click();
  }

  async function handleFileSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    input.value = '';
    await doImport(() => importFromFile(file));
  }

  function toggleUrlInput() {
    showUrlInput = !showUrlInput;
    if (showUrlInput) importUrl = '';
  }

  async function handleUrlImport() {
    if (!importUrl.trim()) return;
    const url = importUrl.trim();
    await doImport(() => importFromUrl(url));
  }

  async function doImport(validate: () => Promise<{ valid: boolean; data?: unknown; error?: string }>) {
    if (importing) return;
    importing = true;
    try {
      const result = await validate();
      if (!result.valid) {
        showToast(result.error ?? 'Invalid emoji pack');
        return;
      }
      const conflict = checkIdConflict((result.data as { id: string }).id, summaries);
      if (conflict) {
        showToast(conflict);
        return;
      }
      const root = getCurrentRootPath() || undefined;
      await createEmojiSet(result.data as import('@app-types/index').CreateEmojiSetRequest, root);
      await refreshEmojiSets();
      activeSetId = (result.data as { id: string }).id;
      showImportPanel = false;
      showUrlInput = false;
      showToast('Imported emoji pack successfully');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Import failed';
      showToast(`Import failed: ${msg}`);
    } finally {
      importing = false;
    }
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<svelte:window onkeydown={handleKeydown} onclick={onClose} />

<div
  bind:this={pickerEl}
  class="emoji-picker"
  style="left: {clampedX()}px; top: {clampedY()}px"
  onclick={(e) => e.stopPropagation()}
  onkeydown={(e) => e.stopPropagation()}
>
  <div class="emoji-picker-header">
    <input
      class="emoji-search"
      type="text"
      placeholder="Search emoji..."
      bind:value={searchQuery}
      autofocus
    />
  </div>

  {#if summaries.length > 1}
    <div class="emoji-set-tabs">
      {#if defaultSummary}
        <button
          class="emoji-set-tab"
          class:active={activeSetId === defaultSummary.id}
          onclick={() => { activeSetId = defaultSummary.id; searchQuery = ''; }}
        >
          Default
        </button>
      {/if}
      {#if customSummaries.length > 0}
        <span class="emoji-set-section-label">Custom</span>
        {#each customSummaries as summary}
          <button
            class="emoji-set-tab"
            class:active={activeSetId === summary.id}
            onclick={() => { activeSetId = summary.id; searchQuery = ''; }}
          >
            {summary.name.length > 20 ? summary.name.slice(0, 17) + '...' : summary.name}
          </button>
        {/each}
      {/if}
    </div>
  {/if}

  <div class="emoji-picker-body">
    {#if activeSet}
      {#each filteredGroups() as group}
        <div class="emoji-group">
          <div class="emoji-group-name">{group.name}</div>
          <div class="emoji-grid">
            {#each group.emoji as emoji}
              <button
                class="emoji-cell"
                class:selected={emoji === currentIcon}
                title={emojiNameMap[emoji] ?? emoji}
                onclick={() => handleSelect(emoji)}
              >
                {emoji}
              </button>
            {/each}
          </div>
        </div>
      {/each}
    {:else}
      <div class="emoji-picker-loading">Loading...</div>
    {/if}
  </div>

  <div class="emoji-picker-footer">
    <div class="emoji-footer-row">
      {#if currentIcon}
        <button class="emoji-remove-btn" onclick={handleRemove}>
          Remove icon
        </button>
      {:else}
        <span class="emoji-hint">Click an emoji to set it as the icon</span>
      {/if}
      <button
        class="emoji-import-btn"
        class:emoji-import-active={showImportPanel}
        onclick={() => { showImportPanel = !showImportPanel; showUrlInput = false; }}
        disabled={importing}
        title="Import emoji pack"
      >
        {importing ? '...' : '⊕'}
      </button>
    </div>
    {#if showImportPanel}
      <div class="emoji-import-panel">
        <button class="emoji-import-file-btn" onclick={handleImportFileClick} disabled={importing}>
          Import from File
        </button>
        <button class="emoji-import-url-toggle" onclick={toggleUrlInput} disabled={importing}>
          {showUrlInput ? 'Hide URL input' : 'Import from URL'}
        </button>
        {#if showUrlInput}
          <div class="emoji-import-url-row">
            <input
              class="emoji-import-url-input"
              type="text"
              placeholder="https://example.com/pack.json"
              bind:value={importUrl}
              onkeydown={(e) => { if (e.key === 'Enter') handleUrlImport(); }}
              disabled={importing}
            />
            <button class="emoji-import-url-submit" onclick={handleUrlImport} disabled={importing || !importUrl.trim()}>
              Go
            </button>
          </div>
        {/if}
      </div>
    {/if}
  </div>

  <input
    bind:this={fileInput}
    class="emoji-file-input"
    type="file"
    accept=".json"
    onchange={handleFileSelected}
  />
</div>

<style>
  .emoji-picker {
    position: fixed;
    z-index: var(--z-index-modal);
    width: 320px;
    max-height: 380px;
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-lg);
    box-shadow: var(--shadow-dropdown);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .emoji-picker-header {
    padding: 8px;
    border-bottom: 1px solid var(--color-border-primary);
  }

  .emoji-search {
    width: 100%;
    box-sizing: border-box;
    padding: 6px 8px;
    font-size: 13px;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-sm);
    background: var(--color-surface-secondary);
    color: var(--color-text-primary);
    outline: none;
  }

  .emoji-search:focus {
    border-color: var(--color-primary);
  }

  .emoji-set-tabs {
    display: flex;
    gap: 2px;
    padding: 4px 8px;
    border-bottom: 1px solid var(--color-border-primary);
    overflow-x: auto;
    scrollbar-width: none;
  }

  .emoji-set-tabs::-webkit-scrollbar {
    display: none;
  }

  .emoji-set-tab {
    padding: 4px 8px;
    font-size: 11px;
    border: none;
    border-radius: var(--border-radius-sm);
    background: transparent;
    color: var(--color-text-secondary);
    cursor: pointer;
    white-space: nowrap;
  }

  .emoji-set-tab.active {
    background: var(--color-primary);
    color: var(--color-text-inverse);
  }

  .emoji-set-tab:hover:not(.active) {
    background: var(--color-surface-hover);
  }

  .emoji-set-section-label {
    display: flex;
    align-items: center;
    padding: 0 4px;
    font-size: 10px;
    color: var(--color-text-tertiary);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    white-space: nowrap;
  }

  .emoji-set-section-label::before {
    content: '';
    display: inline-block;
    width: 1px;
    height: 14px;
    background: var(--color-border-secondary);
    margin-right: 4px;
  }

  .emoji-picker-body {
    flex: 1;
    overflow-y: auto;
    padding: 8px;
  }

  .emoji-group {
    margin-bottom: 8px;
  }

  .emoji-group-name {
    font-size: 11px;
    font-weight: 600;
    color: var(--color-text-secondary);
    text-transform: uppercase;
    letter-spacing: 0.5px;
    margin-bottom: 4px;
    position: sticky;
    top: 0;
    background: var(--color-surface-primary);
    padding: 2px 0;
    z-index: var(--z-index-base);
  }

  .emoji-grid {
    display: grid;
    grid-template-columns: repeat(8, 1fr);
    gap: 2px;
  }

  .emoji-cell {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    font-size: 18px;
    border: none;
    border-radius: var(--border-radius-sm);
    background: transparent;
    cursor: pointer;
    padding: 0;
    line-height: 1;
  }

  .emoji-cell:hover {
    background: var(--color-surface-hover-strong);
  }

  .emoji-cell.selected {
    background: var(--color-primary);
    border-radius: var(--border-radius-sm);
  }

  .emoji-picker-loading {
    text-align: center;
    padding: 24px;
    color: var(--color-text-secondary);
    font-size: 13px;
  }

  .emoji-picker-footer {
    padding: 8px;
    border-top: 1px solid var(--color-border-primary);
    display: flex;
    flex-direction: column;
  }

  .emoji-footer-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .emoji-remove-btn {
    padding: 4px 12px;
    font-size: 12px;
    border: 1px solid var(--color-danger);
    border-radius: var(--border-radius-sm);
    background: transparent;
    color: var(--color-danger);
    cursor: pointer;
  }

  .emoji-remove-btn:hover {
    background: var(--color-danger);
    color: var(--color-text-inverse);
  }

  .emoji-hint {
    font-size: 11px;
    color: var(--color-text-tertiary);
  }

  .emoji-import-btn {
    padding: 2px 6px;
    font-size: 14px;
    line-height: 1;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-sm);
    background: transparent;
    color: var(--color-text-secondary);
    cursor: pointer;
  }

  .emoji-import-btn:hover {
    background: var(--color-surface-hover);
  }

  .emoji-import-active {
    border-color: var(--color-primary);
    color: var(--color-primary);
  }

  .emoji-import-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .emoji-import-panel {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--color-border-secondary);
  }

  .emoji-import-file-btn {
    padding: 4px 8px;
    font-size: 11px;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-sm);
    background: var(--color-surface-secondary);
    color: var(--color-text-secondary);
    cursor: pointer;
  }

  .emoji-import-file-btn:hover {
    background: var(--color-surface-hover);
  }

  .emoji-import-file-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .emoji-import-url-toggle {
    padding: 4px 8px;
    font-size: 11px;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-sm);
    background: transparent;
    color: var(--color-text-secondary);
    cursor: pointer;
  }

  .emoji-import-url-toggle:hover {
    background: var(--color-surface-hover);
  }

  .emoji-import-url-toggle:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .emoji-import-url-row {
    display: flex;
    gap: 4px;
  }

  .emoji-import-url-input {
    flex: 1;
    padding: 4px 6px;
    font-size: 11px;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-sm);
    background: var(--color-surface-secondary);
    color: var(--color-text-primary);
    outline: none;
  }

  .emoji-import-url-input:focus {
    border-color: var(--color-primary);
  }

  .emoji-import-url-input:disabled {
    opacity: 0.5;
  }

  .emoji-import-url-submit {
    padding: 4px 8px;
    font-size: 11px;
    border: 1px solid var(--color-primary);
    border-radius: var(--border-radius-sm);
    background: var(--color-primary);
    color: var(--color-text-inverse);
    cursor: pointer;
  }

  .emoji-import-url-submit:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .emoji-file-input {
    display: none;
  }
</style>