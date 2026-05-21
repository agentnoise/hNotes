;; hnotes Test Plugin — server-side WASM
;;
;; Exercises three of the five host functions on every handle_request:
;;   1. hnotes_write_note   — writes a marker file
;;   2. hnotes_read_note    — reads the marker back, then writes the
;;                            bytes to a second file (so we can verify
;;                            read_note returned the right content)
;;   3. hnotes_list_files   — lists the workspace, returns the listing
;;                            as the HTTP response body
;;
;; (hnotes_query_database and hnotes_http_fetch are demonstrated via the
;; runtime's unit tests in src/plugins/runtime.rs; embedding them here
;; would require the user to have a known database / public URL.)
;;
;; Memory layout (1 page = 65 536 B, easily enough):
;;   0..16     "plugin-marker.md"           (UTF-8, 16 bytes)
;;   32..50    "plugin-readback.md"         (UTF-8, 18 bytes)
;;   64..89    "hnotes-test-plugin marker"  (marker content, 25 bytes)
;;   256..768  read-note result buffer (cap 512)
;;   2048..    list-files result buffer (cap 16384) — also the
;;             handle_request return string (null-terminated by virtue
;;             of memory being zero-initialized past the written bytes).
(module
  (import "hnotes" "hnotes_read_note"
    (func $read (param i32 i32 i32 i32) (result i32)))
  (import "hnotes" "hnotes_write_note"
    (func $write (param i32 i32 i32 i32) (result i32)))
  (import "hnotes" "hnotes_list_files"
    (func $list (param i32 i32 i32 i32) (result i32)))

  (memory (export "memory") 2)

  (data (i32.const 0)   "plugin-marker.md")
  (data (i32.const 32)  "plugin-readback.md")
  (data (i32.const 64)  "hnotes-test-plugin marker")

  (func (export "handle_request") (result i32)
    ;; WAT requires (local ...) declarations to precede any instructions.
    (local $rd_rc i32)

    ;; 1. write_note("plugin-marker.md", "hnotes-test-plugin marker")
    (drop (call $write
      (i32.const 0)  (i32.const 16)   ;; path,    path_len
      (i32.const 64) (i32.const 25))) ;; content, content_len

    ;; 2. read_note("plugin-marker.md", out=256, cap=512)
    (call $read
      (i32.const 0)   (i32.const 16)
      (i32.const 256) (i32.const 512))
    local.set $rd_rc

    ;; 3. Only if read_note returned >0 bytes, write_note them to the
    ;;    readback file so users can compare files on disk to confirm
    ;;    read_note actually returned the right content.
    (if (i32.gt_s (local.get $rd_rc) (i32.const 0))
      (then
        (drop (call $write
          (i32.const 32)  (i32.const 18)         ;; "plugin-readback.md"
          (i32.const 256) (local.get $rd_rc))))) ;; bytes from read

    ;; 4. list_files(prefix="", out=2048, cap=16384). Empty prefix means
    ;;    "from workspace root". Result is newline-separated paths.
    (drop (call $list
      (i32.const 0)    (i32.const 0)    ;; empty prefix
      (i32.const 2048) (i32.const 16384)))

    ;; Return the listing buffer offset. The runtime reads bytes from
    ;; this offset until a NUL byte — memory past the listed range is
    ;; zero-initialized, so this naturally terminates.
    i32.const 2048
  )
)
