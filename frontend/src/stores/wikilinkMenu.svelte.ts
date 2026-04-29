/**
 * WikilinkMenu store — reactive bridge between the TipTap wikilink extension
 * and the WikilinkMenu Svelte component.
 *
 * Delegates to the generic floatingMenu store factory.
 */

import type { WikilinkItem } from '@utils/wikilinkExtension';
import { createFloatingMenuStore } from './floatingMenu.svelte';

const api = createFloatingMenuStore<WikilinkItem>();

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