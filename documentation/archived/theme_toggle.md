# Theme Toggle — Light/Dark Mode Switching

## Overview

The theme toggle feature (Goal 11b) implements a light/dark mode switch for hnotes. It uses CSS custom properties defined in Goal 11a and adds runtime switching capability via a `data-theme` attribute on the `<html>` element.

## How It Works

### Theme Switching Mechanism

1. **CSS Custom Properties**: All visual styling uses `var(--property, fallback)` references defined in `src/styles/theme.css`.
2. **`data-theme` Attribute**: The `<html>` element has a `data-theme` attribute set to either `