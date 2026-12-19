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
;; §81 client model A: a request whose body starts with `{"kind":"` is a
;; command, fence or view request from hnotes (hnotes puts `kind` first);
;; the reply is a fixed JSON string chosen by the letter after it:
;;   c / s → slash or palette command: {"insert": …, "message": …}
;;   f     → endpoint fence: {"svg": …}
;;   v     → a call from a sandboxed view: {"pong": true, …}
;; Anything else runs the original marker/list exercise below.
;;
;; Memory layout (1 page = 65 536 B, easily enough):
;;   0..16     "plugin-marker.md"           (UTF-8, 16 bytes)
;;   32..50    "plugin-readback.md"         (UTF-8, 18 bytes)
;;   64..89    "hnotes-test-plugin marker"  (marker content, 25 bytes)
;;   256..768  read-note result buffer (cap 512)
;;   2048..    list-files result buffer (cap 16384) — also the
;;             handle_request return string (null-terminated by virtue
;;             of memory being zero-initialized past the written bytes).
;;   100..109  `{"kind":"` prefix
;;   20000..   request body buffer (cap 4096)
;;   30000..   command reply, 31000.. fence reply, 32000.. view reply
(module
  (import "hnotes" "hnotes_read_note"
    (func $read (param i32 i32 i32 i32) (result i32)))
  (import "hnotes" "hnotes_write_note"
    (func $write (param i32 i32 i32 i32) (result i32)))
  (import "hnotes" "hnotes_list_files"
    (func $list (param i32 i32 i32 i32) (result i32)))
  (import "hnotes" "hnotes_get_request_body"
    (func $body (param i32 i32) (result i32)))

  (memory (export "memory") 2)

  (data (i32.const 0)   "plugin-marker.md")
  (data (i32.const 32)  "plugin-readback.md")
  (data (i32.const 64)  "hnotes-test-plugin marker")
  (data (i32.const 100) "{\"kind\":\"")
  (data (i32.const 30000) "{\"insert\":\"[hnotes-test-plugin stamp]\",\"message\":\"Test plugin: stamped\"}")
  (data (i32.const 31000) "{\"svg\":\"<svg xmlns='http://www.w3.org/2000/svg' width='220' height='40'><rect width='220' height='40' rx='6' fill='#dbeafe'/><text x='12' y='25' font-size='14' fill='#1e3a8a'>hnotes test fence</text></svg>\"}")
  (data (i32.const 32000) "{\"pong\":true,\"from\":\"hnotes-test-plugin\"}")

  ;; 1 when the `len` bytes at $a equal those at $b.
  (func $same (param $a i32) (param $b i32) (param $len i32) (result i32)
    (local $i i32)
    (loop $next
      (if (i32.ge_u (local.get $i) (local.get $len))
        (then (return (i32.const 1))))
      (if (i32.ne
            (i32.load8_u (i32.add (local.get $a) (local.get $i)))
            (i32.load8_u (i32.add (local.get $b) (local.get $i))))
        (then (return (i32.const 0))))
      (local.set $i (i32.add (local.get $i) (i32.const 1)))
      (br $next))
    (i32.const 0))

  (func (export "handle_request") (result i32)
    ;; WAT requires (local ...) declarations to precede any instructions.
    (local $rd_rc i32)
    (local $n i32)
    (local $k i32)

    ;; §81: a command / fence / view request?
    (local.set $n (call $body (i32.const 20000) (i32.const 4096)))
    (if (i32.gt_s (local.get $n) (i32.const 9))
      (then
        (if (call $same (i32.const 20000) (i32.const 100) (i32.const 9))
          (then
            (local.set $k (i32.load8_u (i32.const 20009)))
            (if (i32.eq (local.get $k) (i32.const 102)) ;; 'f'
              (then (return (i32.const 31000))))
            (if (i32.eq (local.get $k) (i32.const 118)) ;; 'v'
              (then (return (i32.const 32000))))
            (return (i32.const 30000))))))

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
