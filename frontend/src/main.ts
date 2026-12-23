/**
 * Frontend entry point.
 *
 * Initializes the theme BEFORE mounting the app component. This
 * eliminates the Flash Of Unstyled Content (FOUC) that happens when
 * the saved theme mode isn't applied until the first render of
 * App.svelte. Calling `initTheme()` here reads localStorage and sets
 * `data-theme` on `<html>` before the user sees any pixels.
 */
import './styles/theme.css';
import './styles/notebook.css';
import './styles/notebook-views.css';
import { mount } from 'svelte';
import { initTheme } from '@stores/theme.svelte';
import App from './App.svelte';

await initTheme();

const el = document.getElementById('app');
if (!el) throw new Error('Root #app element not found');
const app = mount(App, { target: el });

export default app;
