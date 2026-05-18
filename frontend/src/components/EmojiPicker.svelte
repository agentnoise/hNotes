<script lang="ts">
  /**
   * EmojiPicker.svelte — A popover emoji picker for selecting custom file tree icons.
   *
   * Props:
   *  - currentIcon: the currently selected emoji (or null for default)
   *  - onSelect: callback when an emoji is chosen (null = remove icon)
   *  - onClose: callback when the picker should close
   */
  import { getEmojiSetSummaries, getFullEmojiSet, loadEmojiSets } from '@stores/emojiSets.svelte';
  import type { EmojiGroup, EmojiSet } from '@app-types/index';

  let { currentIcon = null as string | null, x, y, onSelect, onClose }: {
    currentIcon?: string | null;
    x: number;
    y: number;
    onSelect: (emoji: string | null) => void;
    onClose: () => void;
  } = $props();

  let searchQuery = $state('');
  let activeSetId = $state('default');
  let activeSet = $state<EmojiSet | null>(null);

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
    return activeSet.groups.map((group: EmojiGroup) => ({
      ...group,
      emoji: group.emoji.filter((e: string) => {
        const name = emojiNameMap[e] ?? '';
        return e.includes(q) || name.includes(q);
      }),
    })).filter((group: EmojiGroup & { emoji: string[] }) => group.emoji.length > 0);
  });

  // Static emoji→name map for search. In v2 this could come from enriched emoji-set data.
  const emojiNameMap: Record<string, string> = {
    '📁': 'file folder', '📂': 'open folder', '📄': 'page', '📝': 'memo',
    '🎯': 'target', '💡': 'idea', '💼': 'briefcase', '📌': 'pin', '📎': 'paperclip',
    '🔨': 'hammer', '🔧': 'wrench', '🔒': 'lock', '🔑': 'key', '💾': 'floppy',
    '💻': 'laptop', '📱': 'phone', '📊': 'chart', '📈': 'trending', '🗓️': 'calendar',
    '📋': 'clipboard', '🗂️': 'card index', '📰': 'newspaper', '📕': 'book',
    '📗': 'green book', '📘': 'blue book', '📙': 'orange book', '📓': 'notebook',
    '📔': 'notebook decorated', '📒': 'ledger', '🔖': 'bookmark', '🏷️': 'label',
    '✏️': 'pencil', '🖊️': 'pen', '🖍️': 'crayon', '📐': 'triangular ruler',
    '📏': 'ruler', '✂️': 'scissors', '🗃️': 'card file',
    '👤': 'person', '👥': 'people', '👨': 'man', '👩': 'woman', '👶': 'baby',
    '🧑': 'person', '🧑‍💻': 'technologist', '🧑‍🏫': 'teacher', '🧑‍⚕️': 'health worker',
    '🧑‍🔬': 'scientist', '🧑‍🎨': 'artist', '🧑‍🚀': 'astronaut', '🧑‍✈️': 'pilot',
    '🦸': 'superhero', '🦹': 'supervillain', '👼': 'angel', '🎅': 'santa', '🤶': 'mrs claus',
    '🧑‍🎄': 'merry christmas',
    '🌱': 'seedling', '🌿': 'herb', '🍀': 'clover', '🌳': 'deciduous tree',
    '🌴': 'palm tree', '🌻': 'sunflower', '🌸': 'cherry blossom', '🌺': 'hibiscus',
    '🍁': 'maple leaf', '🍂': 'fallen leaf', '🌈': 'rainbow', '☀️': 'sun',
    '🌙': 'moon', '⭐': 'star', '🔥': 'fire', '💧': 'droplet', '❄️': 'snowflake',
    '🌊': 'wave', '🏔️': 'mountain', '🌋': 'volcano',
    '🏠': 'house', '🏡': 'house garden', '🏢': 'office', '🏗️': 'construction',
    '⛪': 'church', '🕌': 'mosque', '🏰': 'castle', '🗽': 'statue of liberty',
    '🎡': 'ferris wheel', '🎢': 'roller coaster', '✈️': 'airplane', '🚀': 'rocket',
    '🚁': 'helicopter', '🚂': 'locomotive', '🚗': 'car', '🚕': 'taxi', '🚌': 'bus',
    '🚎': 'trolleybus', '⛵': 'sailboat', '🗺️': 'world map',
    '🍎': 'red apple', '🍊': 'tangerine', '🍋': 'lemon', '🍌': 'banana',
    '🍉': 'watermelon', '🍇': 'grapes', '🍓': 'strawberry', '🫐': 'blueberries',
    '🍒': 'cherries', '🥑': 'avocado', '☕': 'coffee', '🍵': 'teacup',
    '🧃': 'juice box', '🍺': 'beer', '🍽️': 'fork knife plate', '🥗': 'green salad',
    '🍕': 'pizza', '🍔': 'hamburger', '🌮': 'taco', '🍣': 'sushi',
    '❤️': 'red heart', '🧡': 'orange heart', '💛': 'yellow heart', '💚': 'green heart',
    '💙': 'blue heart', '💜': 'purple heart', '🖤': 'black heart', '🤍': 'white heart',
    '✅': 'check mark', '❌': 'cross mark', '⚠️': 'warning', '♻️': 'recycling',
    '🔴': 'red circle', '🟢': 'green circle', '🔵': 'blue circle', '🏆': 'trophy',
    '🎖️': 'medal', '💯': 'hundred', '🔝': 'top',
    '⚽': 'soccer', '🏀': 'basketball', '🏈': 'football', '⚾': 'baseball',
    '🎾': 'tennis', '🏐': 'volleyball', '🎮': 'game', '🎲': 'dice', '🧩': 'puzzle',
    '🎨': 'art', '🎭': 'performing arts', '🎵': 'musical note', '🎶': 'notes',
    '🎤': 'microphone', '🎸': 'guitar', '🎹': 'piano', '🥁': 'drum', '🎬': 'clapper',
    '🏋️': 'weightlifter',
    '🐶': 'dog', '🐱': 'cat', '🐭': 'mouse', '🐹': 'hamster', '🐰': 'rabbit',
    '🦊': 'fox', '🐻': 'bear', '🐼': 'panda', '🐨': 'koala', '🐯': 'tiger',
    '🦁': 'lion', '🐮': 'cow', '🐷': 'pig', '🐸': 'frog', '🐵': 'monkey',
    '🐔': 'chicken', '🐧': 'penguin', '🐦': 'bird', '🦅': 'eagle', '🦋': 'butterfly',
  };

  let summaries = $derived(getEmojiSetSummaries());

  function handleSelect(emoji: string) {
    onSelect(emoji);
  }

  function handleRemove() {
    onSelect(null);
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      onClose();
    }
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<svelte:window onkeydown={handleKeydown} onclick={onClose} />

<div
  class="emoji-picker"
  style="left: {x}px; top: {y}px"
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
      {#each summaries as summary}
        <button
          class="emoji-set-tab"
          class:active={activeSetId === summary.id}
          onclick={() => { activeSetId = summary.id; searchQuery = ''; }}
        >
          {summary.name}
        </button>
      {/each}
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
    {#if currentIcon}
      <button class="emoji-remove-btn" onclick={handleRemove}>
        Remove icon
      </button>
    {:else}
      <span class="emoji-hint">Click an emoji to set it as the icon</span>
    {/if}
  </div>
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
    align-items: center;
    justify-content: center;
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
</style>