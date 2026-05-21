//! Compile `test-plugin/server/index.wat` to `test-plugin/server/index.wasm`.
//!
//! Run from the repo root:
//!     cargo run --example build_test_plugin_wasm
//!
//! Then rebuild the zip:
//!     cd test-plugin && python3 build.py
//!
//! Lives in `examples/` (not `src/bin/`) so it doesn't pollute the
//! release binary's compile graph — `wat` is a dev-dependency.

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let wat_path = std::path::Path::new("test-plugin/server/index.wat");
    let wasm_path = std::path::Path::new("test-plugin/server/index.wasm");

    let wat_src = std::fs::read_to_string(wat_path)
        .map_err(|e| format!("Failed to read {}: {}", wat_path.display(), e))?;

    let wasm = wat::parse_str(&wat_src)
        .map_err(|e| format!("WAT parse failed: {}", e))?;

    std::fs::write(wasm_path, &wasm)
        .map_err(|e| format!("Failed to write {}: {}", wasm_path.display(), e))?;

    println!(
        "Wrote {} ({} bytes from {}).",
        wasm_path.display(),
        wasm.len(),
        wat_path.display()
    );
    Ok(())
}
