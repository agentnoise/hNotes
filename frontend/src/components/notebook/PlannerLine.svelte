<script lang="ts">
  /** PlannerLine — a page or folder in a section of a planner page: its icon
   *  in its folder's color, its name, and something about it at the end. */
  import PageIcon from '@components/notebook/PageIcon.svelte';

  interface Props {
    path: string;
    name: string;
    about: string;
    onOpen: () => void;
    folder?: boolean;
    missing?: boolean;
  }
  let { path, name, about, onOpen, folder = false, missing = false }: Props = $props();
</script>

<button type="button" class="line" class:line--missing={missing} title={path} disabled={missing} onclick={onOpen}>
  <PageIcon {path} {folder} colored />
  <span class="line__name">{name}</span>
  <span class="line__about">{about}</span>
</button>

<style>
  .line {
    box-sizing: border-box;
    flex: 1;
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-width: 0;
    min-height: 36px;
    margin: 0;
    padding: 4px 10px;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    text-align: left;
    cursor: pointer;
  }
  .line:hover:not(:disabled) {
    background: var(--color-surface-hover);
  }
  .line--missing {
    color: var(--color-text-secondary);
    text-decoration: line-through;
    cursor: default;
  }

  .line__name {
    flex: 1;
    min-width: 0;
    font-size: 17px;
    font-weight: 500;
    line-height: 1.3;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .line__about {
    flex: none;
    max-width: 55%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 14.5px;
    color: var(--color-text-secondary);
  }

  @container (max-width: 470px) {
    .line {
      padding-left: 0;
      padding-right: 0;
    }
  }

  @media (pointer: coarse) {
    .line {
      min-height: 44px;
    }
  }
</style>
