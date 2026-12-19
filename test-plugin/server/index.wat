;; hnotes Test Plugin — server WASM, host interface v1, hand-written WAT.
;;
;; Build: `cargo run --example build_test_plugin_wasm` (→ index.wasm), then
;; `python3 test-plugin/build.py` (→ the zip). The backend's tests include
;; index.wasm, so rebuild it after editing this file.
;;
;; A v1 plugin exports `memory`, `hnotes_alloc(len) -> ptr` and
;; `hnotes_handle(ptr, len) -> i64`. hnotes allocates the request envelope
;; (JSON: interface, plugin, trigger, method, path, body) with hnotes_alloc
;; and passes it to hnotes_handle, which answers with `(ptr << 32) | len` of
;; the response body. Host functions come from the `hnotes_v1` module and
;; return the same packed form (or a negative error code).
;;
;; This plugin answers by the endpoint called (the envelope's "path"):
;;   command → a slash / palette command reply: {"insert": …, "message": …}
;;   fence   → an endpoint fence:                {"svg": …}
;;   view    → a call from a sandboxed view:     {"pong": true, …}
;;   anything else (ping, echo) → the file exercise: write plugin-marker.md,
;;   read it back into plugin-readback.md, answer with the workspace's notes
;;   (file_list, a JSON array).
;;
;; Memory: page 0 holds the constants below; hnotes_alloc is a bump
;; allocator from page 1 (each call gets a fresh instance, so nothing is
;; ever freed).
(module
  (import "hnotes_v1" "file_read"  (func $file_read  (param i32 i32 i32) (result i64)))
  (import "hnotes_v1" "file_write" (func $file_write (param i32 i32 i32 i32 i32) (result i64)))
  (import "hnotes_v1" "file_list"  (func $file_list  (param i32 i32 i32) (result i64)))

  (memory (export "memory") 2)
  (global $heap (mut i32) (i32.const 65536))

  (data (i32.const 0)   "plugin-marker.md")             ;; 16 bytes
  (data (i32.const 32)  "plugin-readback.md")           ;; 18 bytes
  (data (i32.const 64)  "hnotes-test-plugin marker")    ;; 25 bytes
  (data (i32.const 100) "\"path\":\"")                       ;; 8 bytes
  (data (i32.const 120) "command\"")                     ;; 8 bytes
  (data (i32.const 130) "fence\"")                       ;; 6 bytes
  (data (i32.const 140) "view\"")                        ;; 5 bytes
  (data (i32.const 1000) "{\"insert\":\"[hnotes-test-plugin stamp]\",\"message\":\"Test plugin: stamped\"}")
  (data (i32.const 2000) "{\"svg\":\"<svg xmlns='http://www.w3.org/2000/svg' width='220' height='40'><rect width='220' height='40' rx='6' fill='#dbeafe'/><text x='12' y='25' font-size='14' fill='#1e3a8a'>hnotes test fence</text></svg>\"}")
  (data (i32.const 3000) "{\"pong\":true,\"from\":\"hnotes-test-plugin\"}")

  ;; hnotes_alloc: bump allocator, growing memory as needed (0 = no memory).
  (func (export "hnotes_alloc") (param $n i32) (result i32)
    (local $p i32) (local $need i32)
    (local.set $p (global.get $heap))
    (global.set $heap (i32.add (local.get $p) (local.get $n)))
    (local.set $need
      (i32.sub (i32.div_u (i32.add (global.get $heap) (i32.const 65535)) (i32.const 65536)) (memory.size)))
    (if (i32.gt_s (local.get $need) (i32.const 0))
      (then (if (i32.eq (memory.grow (local.get $need)) (i32.const -1)) (then (return (i32.const 0))))))
    (local.get $p))

  ;; (ptr << 32) | len
  (func $pack (param $p i32) (param $l i32) (result i64)
    (i64.or (i64.shl (i64.extend_i32_u (local.get $p)) (i64.const 32)) (i64.extend_i32_u (local.get $l))))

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

  ;; The address just after `"path":"` in the envelope, or 0.
  (func $path_at (param $p i32) (param $l i32) (result i32)
    (local $i i32)
    (loop $next
      (if (i32.gt_u (i32.add (local.get $i) (i32.const 8)) (local.get $l))
        (then (return (i32.const 0))))
      (if (call $same (i32.add (local.get $p) (local.get $i)) (i32.const 100) (i32.const 8))
        (then (return (i32.add (i32.add (local.get $p) (local.get $i)) (i32.const 8)))))
      (local.set $i (i32.add (local.get $i) (i32.const 1)))
      (br $next))
    (i32.const 0))

  (func (export "hnotes_handle") (param $p i32) (param $l i32) (result i64)
    (local $at i32)
    (local $read i64)

    ;; §81 client model A: answer hnotes' UI by endpoint.
    (local.set $at (call $path_at (local.get $p) (local.get $l)))
    (if (local.get $at)
      (then
        (if (call $same (local.get $at) (i32.const 120) (i32.const 8))
          (then (return (call $pack (i32.const 1000) (i32.const 72)))))
        (if (call $same (local.get $at) (i32.const 130) (i32.const 6))
          (then (return (call $pack (i32.const 2000) (i32.const 207)))))
        (if (call $same (local.get $at) (i32.const 140) (i32.const 5))
          (then (return (call $pack (i32.const 3000) (i32.const 41)))))))

    ;; 1. Write the marker note (space 0 = the workspace).
    (drop (call $file_write (i32.const 0)
      (i32.const 0) (i32.const 16)     ;; "plugin-marker.md"
      (i32.const 64) (i32.const 25)))  ;; "hnotes-test-plugin marker"

    ;; 2. Read it back; if that worked, write the bytes to the readback note.
    (local.set $read (call $file_read (i32.const 0) (i32.const 0) (i32.const 16)))
    (if (i64.gt_s (local.get $read) (i64.const 0))
      (then
        (drop (call $file_write (i32.const 0)
          (i32.const 32) (i32.const 18)                                          ;; "plugin-readback.md"
          (i32.wrap_i64 (i64.shr_u (local.get $read) (i64.const 32)))           ;; ptr
          (i32.wrap_i64 (local.get $read))))))                                   ;; len

    ;; 3. Answer with the workspace's notes (a JSON array), or the error.
    (call $file_list (i32.const 0) (i32.const 0) (i32.const 0)))
)
