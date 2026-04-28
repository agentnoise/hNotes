import './styles/theme.css';
import { mount } from 'svelte';
import App from './App.svelte';

const el = document.getElementById('app');
if (!el) throw new Error('Root #app element not found');
const app = mount(App, { target: el });

export default app;
