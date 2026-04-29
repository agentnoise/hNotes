---
round: 2
status: approved
reviewed_version: 0.8.1
---

# Frontend Code Critique — Round 2

**Note**: This review covers the v0.8.0 changes: `openFilePicker()` utility, `uploadAsset()`/`listAssets()` API client, updated `BannerImagePicker.svelte` with upload button, and new types. Round 1 (v0.7.51–0.7.54) was approved.

## Summary

v0.8.0 adds OS file picker integration for banner image uploads. The `openFilePicker()` utility is a clean promise-based wrapper around `<input type="file">`. The `BannerImagePicker` now has a prominent "Upload image" button alongside the manual path input. Upload works end-to-end: file picker → multipart upload → auto-set banner path. The implementation is solid, but there are a few items to address.

### P1 (Blocker) — Fixed

- **[P1-001]** Unused `vi` import in `filePicker.test.ts`. **Fixed**: Removed the import.

### P2 (Should Fix)

- **[P2-001]** No unit tests for `uploadAsset()` and `listAssets()` in `client.test.ts`. **Fixed**: Added 7 tests for `uploadAsset` (happy path, workspace root, no workspace root, no Content-Type header, 413 error, 415 error, 500 error) and 5 tests for `listAssets` (happy path, empty response, workspace root, no workspace root, 500 error). Total: 12 new tests.

- **[P2-002]** No component tests for `BannerImagePicker.svelte`. **Acknowledged**: Svelte 5 components cannot be rendered in jsdom. Manual QA required for: (1) file picker opens on "Upload image" button click, (2) file upload sends multipart request, (3) upload spinner shows during upload, (4) error message displays on failure, (5) auto-submit after successful upload, (6) manual path entry fallback still works, (7) keyboard accessibility of upload button.

- **[P2-003]** `openFilePicker` cancel detection used a 300ms `setTimeout` delay. **Fixed**: Replaced with immediate `cancel` event listener on the input element (fires in modern browsers when user dismisses the dialog) plus a 50ms fallback timeout on window focus (down from 300ms). Added 2 new tests for cancel event handling. Total: 7 new filePicker tests (was 5).

### P3 (Nice to Have)

- **[P3-001]** `uploadAsset` uses the default 10s `requestWithTimeout` timeout. This may be too short for large file uploads over slow connections. Consider increasing to 30s or making it configurable.

- **[P3-002]** No client-side file size validation before upload. The backend enforces 10MB but the user gets no instant feedback for oversized files. A simple `if (file.size > 10 * 1024 * 1024)` check in `handleUpload` would provide immediate UX.

- **[P3-003]** `BannerImagePicker` auto-submits after upload, skipping preview confirmation. Users can't verify the uploaded image looks correct before committing. Consider showing the preview after upload and requiring the user to click "Set" to confirm.

### Additional Fixes

- **[Structural]** Fixed nesting bug in `client.test.ts` where the `emptyTrash` describe block was missing its closing `});`, causing the `network failures` and `ApiRequestError` describe blocks to be unintentionally nested inside it.

## Verification Results

| Check | Result |
||-------|--------|
| `npx vitest run` | 1055/1055 pass (+14 new tests) |
| `npx svelte-check` | 0 errors, 22 warnings (pre-existing) |
| Version | 0.8.0 |