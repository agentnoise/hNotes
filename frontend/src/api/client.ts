// hnotes-frontend API client — barrel re-export.
//
// As of 2026-06-06 (Pattern 8 frontend close), the 1,151-LOC monolith was
// split by domain into per-feature modules in this directory. This file
// preserves the historical `@api/client` import path used by ~50 callers
// (and the colocated `client.test.ts` integration suite) — to add a new
// endpoint, add it to the matching domain module and re-export here.
//
// Domain modules:
//   http.ts          — request<T>, requestText, requestStream, retry,
//                      timeout, ApiRequestError, isAuthEndpoint, RequestOptions
//   system.ts        — health, listDirectory, checkStorage, createDirectory, getFileTree
//   notes.ts         — notes CRUD, move, trash, tags, batch
//   assets.ts        — uploadAsset, listAssets
//   search.ts        — searchNotes
//   importExport.ts  — importNotes, exportWorkspace, exportNote
//   databases.ts     — databases + rows + queryDatabase
//   whiteboards.ts   — .whiteboard file CRUD
//   templates.ts     — list/create/delete/instantiate
//   icons.ts         — icons + emoji sets
//   apiKeys.ts       — admin API keys
//   authClient.ts    — pincode setup, login/logout, change pincode
//   plugins.ts       — list/upload/enable/disable/delete + settings

export type { RequestOptions } from './http';
export {
  ApiRequestError,
  isAuthEndpoint,
  request,
} from './http';

export {
  healthCheck,
  listDirectory,
  checkStorage,
  createDirectory,
  getFileTree,
} from './system';

export {
  getNote,
  createNote,
  updateNote,
  deleteNote,
  moveNote,
  listTrash,
  restoreFromTrash,
  emptyTrash,
  getTags,
  getTagNotes,
  batchTrash,
  batchMove,
} from './notes';

export { uploadAsset, listAssets } from './assets';

export { searchNotes, rebuildIndexes } from './search';
export type { IndexRebuildResult } from './search';
export { getPdfAnnotations, savePdfAnnotations } from './pdfAnnotations';
export {
  getGitStatus,
  gitInit,
  gitCommit,
  gitLog,
  gitDiff,
  gitRestore,
  getGitRemote,
  setGitRemote,
  gitPush,
  gitFetch,
  gitPull,
  disconnectGitRemote,
} from './git';
export { getEmbeddingsStatus, reindexEmbeddings, getRelatedNotes } from './embeddings';

export { importNotes, exportWorkspace, exportNote } from './importExport';

export {
  createDatabase,
  getDatabase,
  updateDatabase,
  deleteDatabase,
  createRow,
  updateRow,
  deleteRows,
  restoreRows,
  reorderRows,
  queryDatabase,
} from './databases';

export { runUnifiedQuery } from './notequery';

export {
  createWhiteboard,
  getWhiteboard,
  updateWhiteboard,
} from './whiteboards';

export {
  createWrittenNote,
  getWrittenNote,
  updateWrittenNote,
} from './writtenNotes';

export {
  listTemplates,
  createTemplate,
  deleteTemplate,
  instantiateTemplate,
} from './templates';

export { getIcons, setIcon, removeIcon } from './icons';

export {
  listApiKeys,
  createApiKey,
  deleteApiKey,
} from './apiKeys';

export {
  getAuthStatus,
  setupPincode,
  login,
  logout,
  changePincode,
} from './authClient';

export {
  listPlugins,
  getPluginDetail,
  uploadPlugin,
  enablePlugin,
  disablePlugin,
  deletePlugin,
  getPluginSettings,
  updatePluginSettings,
  getPluginRegistry,
  refreshPluginRegistry,
  installFromRegistry,
  callPluginEndpoint,
} from './plugins';
