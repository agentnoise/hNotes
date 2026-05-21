#!/usr/bin/env python3
"""Build the test plugin: emits server/index.wasm + hnotes-test-plugin.zip.

The WASM module is the smallest valid one that satisfies the runtime:
exports `memory` (1 page) and a `handle_request` function returning i32.
That's enough for `PluginRuntime::load_plugin` to compile and store it.

Output:
  test-plugin/server/index.wasm
  test-plugin/hnotes-test-plugin.zip   ← upload this in Settings → Plugins
"""
from __future__ import annotations

import struct
import zipfile
from pathlib import Path


def leb128_u(n: int) -> bytes:
    out = bytearray()
    while True:
        b = n & 0x7f
        n >>= 7
        if n == 0:
            out.append(b)
            return bytes(out)
        out.append(b | 0x80)


def build_wasm() -> bytes:
    # (module
    #   (memory (export "memory") 1)
    #   (func (export "handle_request") (result i32) i32.const 0))
    out = bytearray()
    out += b'\x00asm'                # magic
    out += struct.pack('<I', 1)      # version

    # Type section: [ () → (i32) ]
    types = bytearray()
    types += leb128_u(1)             # 1 type
    types += b'\x60'                 # functype tag
    types += leb128_u(0)             # 0 params
    types += leb128_u(1) + b'\x7f'   # 1 result: i32
    out += b'\x01' + leb128_u(len(types)) + types

    # Function section: [ type 0 ]
    funcs = bytearray()
    funcs += leb128_u(1) + leb128_u(0)
    out += b'\x03' + leb128_u(len(funcs)) + funcs

    # Memory section: [ limits min=1 ]
    mem = bytearray()
    mem += leb128_u(1) + b'\x00' + leb128_u(1)
    out += b'\x05' + leb128_u(len(mem)) + mem

    # Export section: "memory" → memidx 0,  "handle_request" → funcidx 0
    exp = bytearray()
    exp += leb128_u(2)               # 2 exports
    exp += leb128_u(len('memory')) + b'memory' + b'\x02' + leb128_u(0)
    exp += leb128_u(len('handle_request')) + b'handle_request' + b'\x00' + leb128_u(0)
    out += b'\x07' + leb128_u(len(exp)) + exp

    # Code section: 1 function body — i32.const 0; end
    body = bytearray()
    body += leb128_u(0)              # 0 local decls
    body += b'\x41\x00'              # i32.const 0
    body += b'\x0b'                  # end
    code = bytearray()
    code += leb128_u(1) + leb128_u(len(body)) + body
    out += b'\x0a' + leb128_u(len(code)) + code

    return bytes(out)


ROOT = Path(__file__).parent
WASM_OUT = ROOT / 'server' / 'index.wasm'
ZIP_OUT = ROOT / 'hnotes-test-plugin.zip'

WASM_OUT.parent.mkdir(parents=True, exist_ok=True)
WASM_OUT.write_bytes(build_wasm())
print(f'Wrote {WASM_OUT}  ({WASM_OUT.stat().st_size} bytes)')

with zipfile.ZipFile(ZIP_OUT, 'w', zipfile.ZIP_DEFLATED) as zf:
    for name, src in [
        ('manifest.json',    ROOT / 'manifest.json'),
        ('client/index.js',  ROOT / 'client' / 'index.js'),
        ('server/index.wasm', WASM_OUT),
    ]:
        zf.write(src, name)

print(f'Wrote {ZIP_OUT}  ({ZIP_OUT.stat().st_size} bytes)')
