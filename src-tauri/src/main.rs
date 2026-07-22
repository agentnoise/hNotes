// Prevents an extra console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! hnotes standalone desktop shell (§68, Phase 2).
//!
//! Decision (A) from the spec: the window is a chromeless native frame over the
//! app's own local server. We spawn the fused backend (built with the
//! `embed-ui` feature) as a Tauri **sidecar**; it serves both the SPA and the
//! API on a loopback port and prints `HNOTES_LISTENING_ON=<url>` on stdout. We
//! read that line, then open the main window pointed at that URL. Because the
//! page origin *is* the backend, the frontend's relative `/api/v1` calls resolve
//! same-origin with no Tauri IPC and no frontend change.

use std::sync::Mutex;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

/// Handle to the spawned backend so we can terminate it when the window closes.
struct Backend(Mutex<Option<CommandChild>>);

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .manage(Backend(Mutex::new(None)))
        .setup(|app| {
            let handle = app.handle().clone();

            // Spawn the fused backend sidecar.
            let sidecar = app.shell().sidecar("hnotes-backend")?;
            let (mut rx, child) = sidecar.spawn()?;
            app.state::<Backend>().0.lock().unwrap().replace(child);

            // Wait for the backend to announce its URL, then open the window.
            tauri::async_runtime::spawn(async move {
                while let Some(event) = rx.recv().await {
                    match event {
                        CommandEvent::Stdout(bytes) => {
                            let line = String::from_utf8_lossy(&bytes);
                            if let Some(rest) =
                                line.trim().strip_prefix("HNOTES_LISTENING_ON=")
                            {
                                match rest.trim().parse::<url::Url>() {
                                    Ok(parsed) => {
                                        if let Err(e) = WebviewWindowBuilder::new(
                                            &handle,
                                            "main",
                                            WebviewUrl::External(parsed),
                                        )
                                        .title("hnotes")
                                        .inner_size(1280.0, 860.0)
                                        .build()
                                        {
                                            eprintln!("failed to open window: {e}");
                                        }
                                    }
                                    Err(e) => eprintln!("bad backend URL {rest:?}: {e}"),
                                }
                                break;
                            }
                        }
                        CommandEvent::Stderr(bytes) => {
                            // Surface backend logs to the shell for debugging.
                            eprint!("{}", String::from_utf8_lossy(&bytes));
                        }
                        _ => {}
                    }
                }
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                if let Some(child) =
                    window.state::<Backend>().0.lock().unwrap().take()
                {
                    let _ = child.kill();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running hnotes desktop");
}
