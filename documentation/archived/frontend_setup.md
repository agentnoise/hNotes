# hnotes Frontend Setup Guide

## Overview

The hnotes frontend is a **Svelte 5 + TypeScript** application built with Vite. It communicates with the Rust backend via a Vite dev proxy, forwarding `/api/v1/` requests to `http://localhost:9080`.

---

## Prerequisites

- **Node.js** ≥ 22 (tested with v22.22.0)
- **npm** ≥ 9 (tested with 9.2.0)
- **Backend** running on `localhost:9080`

---

## Quick Start

### 1. Start the backend

```bash
cd /path/to/hnotes
# Build and run the Rust backend (see documentation/deployment.md)
cargo run
```

The backend listens on `http://localhost:9080` by default.

### 2. Start the frontend dev server

```bash
cd /path/to/hnotes/frontend
npm install
npm run dev
```

The frontend dev server starts on **http://localhost:5173**.

### 3. Verify connection

Open `http://localhost:5173` in your browser. The app will call `/api/v1/health` via the proxy and display the backend status.

---

## Vite Dev Proxy Configuration

The Vite dev server forwards API requests to the backend, avoiding CORS issues during development.

**In `vite.config.ts`:**

```ts
server: {
  port: 5173,
  proxy: {
    '/api/v1': {
      target: 'http://localhost:9080',
      changeOrigin: true,
    },
  },
}
```

**How it works:**

- Browser requests `http://localhost:5173/api/v1/health`
- Vite proxies the request to `http://localhost:9080/api/v1/health`
- The response is returned to the browser as if it came from the same origin
- The `changeOrigin: true` option rewrites the `Host` header to match the target

**Important:** The API client uses relative paths (e.g., `/api/v1/health`) — no full URLs are needed. This works both with the dev proxy and in production if the frontend is served from the same origin as the backend.

---

## Directory Structure

```
frontend/
├── public/
│   └── vite.svg              # Favicon
├── src/
│   ├── api/
│   │   ├── client.ts         # Typed API client (all 10 endpoints)
│   │   └── client.test.ts    # API client unit tests (23 tests)
│   ├── components/           # Svelte UI components (future)
│   ├── routes/               # Route components (future)
│   ├── stores/               # Svelte stores for state management (future)
│   ├── types/
│   │   └── index.ts          # TypeScript interfaces matching backend schemas
│   ├── utils/                # Utility functions (future)
│   ├── App.svelte            # Root Svelte component
│   ├── main.ts               # Entry point (mounts App)
│   └── app.d.ts              # Svelte type declarations
├── eslint.config.js          # ESLint flat config with Svelte plugin
├── .prettierrc               # Prettier config with Svelte plugin
├── vitest.config.ts          # Vitest config with jsdom environment
├── vite.config.ts            # Vite config with proxy + path aliases
├── tsconfig.json             # TypeScript strict mode + path aliases
├── svelte.config.js         # Svelte preprocessor config
├── index.html                # HTML entry point
├── package.json              # Dependencies and scripts
└── .gitignore                # Ignores node_modules, dist, .env
```

### Path Aliases

All config files use consistent path aliases:

| Alias          | Resolves to       |
|----------------|-------------------|
| `@api`         | `src/api/`        |
| `@components`  | `src/components/` |
| `@stores`      | `src/stores/`     |
| `@app-types`   | `src/types/`      |
| `@utils`       | `src/utils/`      |

> **Note:** `@app-types` is used instead of `@types` to avoid conflicts with TypeScript's `@types/` namespace for type declaration packages.

---

## Available npm Scripts

| Script          | Command              | Description                              |
|-----------------|----------------------|------------------------------------------|
| `dev`           | `vite`               | Start dev server on port 5173            |
| `build`         | `vite build`         | Production build to `dist/`              |
| `preview`       | `vite preview`        | Preview production build locally          |
| `check`         | `svelte-check`       | TypeScript type checking                 |
| `check:watch`   | `svelte-check --watch`| Type checking in watch mode             |
| `lint`          | `eslint .`           | Run ESLint on all files                   |
| `format`        | `prettier --write .` | Format all files with Prettier            |
| `test`          | `vitest run`         | Run unit tests once                      |
| `test:watch`    | `vitest`             | Run tests in watch mode                   |

---

## TypeScript Interface Reference

All interfaces match the backend API v0.6.0 response/request schemas. Defined in `src/types/index.ts`.

### Response Types

| Interface            | Fields                                          | Endpoint              |
|----------------------|-------------------------------------------------|-----------------------|
| `FileNode`           | `name`, `path`, `is_dir`, `children?`, `modified?`, `created?`, `size?` | GET `/api/v1/files` |
| `TrashEntry`         | `id`, `original_path`, `is_dir`, `deleted_at`   | DELETE note, GET `/api/v1/trash` |
| `CreateNoteResponse` | `path`                                          | POST `/api/v1/notes`  |
| `UpdateNoteResponse` | `path`, `modified`                              | PUT `/api/v1/notes/{path}` |
| `MoveResponse`       | `path`                                          | PUT `/api/v1/notes/move` |
| `RestoreResponse`   | `path`                                          | POST `/api/v1/trash/restore` |
| `ApiError`           | `error`                                         | All error responses   |

### Request Types

| Interface          | Fields                                    | Endpoint              |
|--------------------|-------------------------------------------|-----------------------|
| `CreateNoteRequest`| `path`, `content?`, `is_folder?`          | POST `/api/v1/notes`  |
| `UpdateNoteRequest`| `content`, `expected_modified?`           | PUT `/api/v1/notes/{path}` |
| `MoveRequest`      | `old_path`, `new_path`                    | PUT `/api/v1/notes/move` |
| `RestoreRequest`   | `trash_id`, `target_path?`               | POST `/api/v1/trash/restore` |

### Optimistic Concurrency Control (OCC)

The `getNote()` function reads the `X-Modified-Time` response header. The `updateNote()` function sends `expected_modified` in the request body. On success, `UpdateNoteResponse.modified` provides the new timestamp for subsequent writes.

---

## API Client

The API client (`src/api/client.ts`) exports typed async functions for all 10 backend endpoints:

| Function           | Method   | Path                      | Returns                |
|--------------------|----------|---------------------------|------------------------|
| `healthCheck()`    | GET      | `/api/v1/health`          | `string` ("OK")        |
| `getFileTree()`    | GET      | `/api/v1/files`           | `FileNode[]`           |
| `getNote(path)`    | GET      | `/api/v1/notes/{path}`    | `{ content, modified }`|
| `createNote(data)` | POST     | `/api/v1/notes`           | `CreateNoteResponse`   |
| `updateNote(path, data)` | PUT | `/api/v1/notes/{path}`    | `UpdateNoteResponse`   |
| `deleteNote(path)` | DELETE   | `/api/v1/notes/{path}`    | `TrashEntry`           |
| `moveNote(data)`   | PUT      | `/api/v1/notes/move`      | `MoveResponse`         |
| `listTrash()`      | GET      | `/api/v1/trash`           | `TrashEntry[]`         |
| `restoreFromTrash(data)` | POST | `/api/v1/trash/restore`  | `RestoreResponse`      |
| `emptyTrash()`     | DELETE   | `/api/v1/trash/empty`     | `void`                 |

All functions throw `ApiRequestError` (with `status` and `body` properties) on non-2xx responses.

---

## Testing

Tests use **Vitest** with the **jsdom** environment and **vi** for mocking.

```bash
npm test          # Run once
npm run test:watch # Watch mode
```

Current test coverage: 23 tests covering all API client functions and error handling.

---

## Version

`0.1.0` — Initial scaffolding (Goal 1)
