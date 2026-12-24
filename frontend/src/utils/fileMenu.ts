/** Right click on a row with a `FileMenu`: open that menu. */
export function openFileMenu(e: MouseEvent): void {
  const button = (e.currentTarget as HTMLElement).querySelector<HTMLElement>('.file-menu__button');
  if (!button) return;
  e.preventDefault();
  if (button.getAttribute('aria-expanded') !== 'true') button.click();
}
