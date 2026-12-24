<script lang="ts">
  /**
   * FileMenu — the three dots beside a page or folder in a list. They show
   * while the row is pointed at or focused, and always on a touch screen.
   * A right click on the row opens the same menu: see `openFileMenu`.
   */
  import PageMenu from '@components/notebook/PageMenu.svelte';
  import { fileMenu } from '@stores/fileActions.svelte';
  import Ellipsis from 'lucide-svelte/icons/ellipsis';

  interface Props {
    path: string;
    folder: boolean;
    name: string;
  }
  let { path, folder, name }: Props = $props();
  let el: HTMLElement | null = $state(null);
  const button = (): HTMLElement | null => el?.querySelector('button') ?? null;
</script>

<span bind:this={el} class="file-menu">
  <PageMenu label="More for {name}" buttonClass="file-menu__button" items={fileMenu(path, folder, button)}>
    <Ellipsis size={18} strokeWidth={2} aria-hidden="true" />
  </PageMenu>
</span>

<style>
  .file-menu {
    flex: none;
    display: flex;
  }

  .file-menu :global(.file-menu__button) {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 34px;
    padding: 0;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-secondary);
    cursor: pointer;
  }
  .file-menu :global(.file-menu__button:hover) {
    background: var(--color-surface-hover);
  }

  /* Out of sight until its row is pointed at, but there for the keyboard. */
  @media (hover: hover) {
    :global([data-file]:not(:hover, :focus-within)) > .file-menu {
      opacity: 0;
    }
  }

  @media (pointer: coarse) {
    .file-menu :global(.file-menu__button) {
      width: 40px;
      height: 44px;
    }
  }
</style>
