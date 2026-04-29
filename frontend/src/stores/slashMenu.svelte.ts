/**
 * SlashMenu store — reactive bridge between the TipTap slash command extension
 * and the SlashMenu Svelte component.
 *
 * Delegates to the generic floatingMenu store factory.
 */

import type { SlashCommandItem } from '@utils/slashCommandItems';
import { createFloatingMenuStore } from './floatingMenu.svelte';

const api = createFloatingMenuStore<SlashCommandItem>();

export const getIsOpen = api.getIsOpen;
export const getItems = api.getItems;
export const getSelectedIndex = api.getSelectedIndex;
export const getDecorationNode = api.getDecorationNode;
export const openMenu = api.openMenu;
export const updateItems = api.updateItems;
export const updateCommand = api.updateCommand;
export const closeMenu = api.closeMenu;
export const selectUp = api.selectUp;
export const selectDown = api.selectDown;
export const executeSelected = api.executeSelected;
export const executeByIndex = api.executeByIndex;
export const setSelectedIndex = api.setSelectedIndex;
export const resetStore = api.resetStore;