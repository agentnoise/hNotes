//! moonraker-sync-plugin server WASM module.
//!
//! Compiled to `wasm32-unknown-unknown` and loaded by the hnotes plugin
//! runtime. `handle_request` runs once per scheduler tick (every 60s) or
//! once per HTTP POST to `/api/v1/plugins/moonraker-sync/poll`.
//!
//! Algorithm per call:
//!   1. Read this workspace's settings via `hnotes_get_settings` (hnotes
//!      §79; falls back to the request body, the older contract).
//!   2. Read the `printers` list setting (hnotes §81 fills in each item's secret
//!      `api_key`); older configs: parse `printers_json`. Each printer's
//!      API key is the secret setting `printer_key:<printer id>` (kept on the
//!      server, never in the workspace); a key still inside `printers_json`
//!      (older configs) is used when there's no secret.
//!   3. Ensure the database exists; create it on first run with the schema
//!      defined in [`build_schema_json`].
//!   4. Load the state file (`<db_path>-state.json`); maps printer id → last
//!      seen Moonraker job id.
//!   5. For each printer, GET its `/server/history/list?limit=50`, diff
//!      against the state cursor, and insert a row per new finished job.
//!   6. Write the updated state file.
//!   7. Return a status pointer.

#![cfg_attr(target_arch = "wasm32", no_main)]

use serde::Deserialize;

// ── Host imports ─────────────────────────────────────────────────────────
// Only declared when building for `wasm32-unknown-unknown`. On host targets
// (used for unit tests) we never call these, and declaring them would either
// fail to link or pull in `mock` symbols we don't want.

#[cfg(target_arch = "wasm32")]
#[link(wasm_import_module = "hnotes")]
unsafe extern "C" {
    fn hnotes_get_request_body(out_ptr: *mut u8, out_cap: i32) -> i32;
    fn hnotes_get_settings(out_ptr: *mut u8, out_cap: i32) -> i32;
    fn hnotes_read_note(p: *const u8, pl: i32, out: *mut u8, cap: i32) -> i32;
    fn hnotes_write_note(p: *const u8, pl: i32, c: *const u8, cl: i32) -> i32;
    fn hnotes_http_fetch(
        url: *const u8,
        ul: i32,
        method: *const u8,
        ml: i32,
        headers: *const u8,
        hl: i32,
        body: *const u8,
        bl: i32,
        out: *mut u8,
        cap: i32,
    ) -> i32;
    fn hnotes_database_exists(p: *const u8, pl: i32) -> i32;
    fn hnotes_database_create(p: *const u8, pl: i32, s: *const u8, sl: i32) -> i32;
    fn hnotes_database_create_row(
        p: *const u8,
        pl: i32,
        r: *const u8,
        rl: i32,
        out: *mut u8,
        cap: i32,
    ) -> i32;
}

// ── Static response buffer ───────────────────────────────────────────────

/// Backing storage for the response string returned to the host. The host
/// reads bytes from this pointer until it encounters a null terminator, so
/// we always reserve a trailing 0 byte. 1KB is plenty for status messages
/// like "ok" or "12 rows added".
#[cfg(target_arch = "wasm32")]
const RESPONSE_CAP: usize = 1024;
#[cfg(target_arch = "wasm32")]
static mut RESPONSE: [u8; RESPONSE_CAP] = [0; RESPONSE_CAP];

#[cfg(target_arch = "wasm32")]
fn write_response(s: &str) -> i32 {
    use std::ptr::addr_of_mut;
    let bytes = s.as_bytes();
    // SAFETY: `RESPONSE` is a static mutable buffer; this is the only
    // writer. The plugin is single-threaded by construction (WASM has no
    // shared memory in this runtime). We use `addr_of_mut!` to avoid the
    // 2024-edition `static_mut_refs` lint.
    unsafe {
        let buf_ptr: *mut u8 = addr_of_mut!(RESPONSE) as *mut u8;
        let n = bytes.len().min(RESPONSE_CAP - 1);
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), buf_ptr, n);
        *buf_ptr.add(n) = 0;
        buf_ptr as i32
    }
}

// ── Settings & printer model ─────────────────────────────────────────────

#[cfg(target_arch = "wasm32")]
#[derive(Debug)]
struct Settings {
    db_path: Option<String>,
    printers: Option<String>,
    printers_json: Option<String>,
    first_run_limit: Option<String>,
}

#[derive(Deserialize, Debug, Clone)]
struct Printer {
    id: String,
    name: String,
    url: String,
    #[serde(default)]
    api_key: Option<String>,
}

#[derive(Deserialize, Debug, Clone)]
struct MoonrakerJob {
    job_id: String,
    #[serde(default)]
    filename: String,
    #[serde(default)]
    status: String,
    // Moonraker emits `null` for these fields on in-progress jobs (start_time
    // may be set, end_time and totals are not). `Option<f64>` accepts both
    // `null` and missing without a custom deserializer.
    #[serde(default)]
    start_time: Option<f64>,
    #[serde(default)]
    end_time: Option<f64>,
    #[serde(default)]
    total_duration: Option<f64>,
    #[serde(default)]
    filament_used: Option<f64>,
}

#[derive(Deserialize, Debug)]
struct MoonrakerHistoryResp {
    result: MoonrakerHistoryResult,
}

#[derive(Deserialize, Debug)]
struct MoonrakerHistoryResult {
    #[serde(default)]
    jobs: Vec<MoonrakerJob>,
}

// ── Status mapping ───────────────────────────────────────────────────────

const FINISHED_STATES: &[&str] = &[
    "completed",
    "cancelled",
    "error",
    "klippy_shutdown",
    "interrupted",
];

fn map_status(raw: &str) -> (&'static str, &str) {
    match raw {
        "completed" => ("Success", ""),
        s if FINISHED_STATES.contains(&s) => ("Failed", s),
        _ => ("Failed", raw),
    }
}

// ── Database schema ──────────────────────────────────────────────────────

/// Build the schema JSON for `hnotes_database_create`. Printer-name options
/// come from the current printer list — see §40C in the goal file for the
/// "static schema" trade-off.
fn build_schema_json(printers: &[Printer]) -> String {
    let printer_options: Vec<String> = printers.iter().map(|p| p.name.clone()).collect();
    serde_json::json!({
        "name": "Print History",
        "columns": [
            { "id": "col_file", "name": "File", "type": "text" },
            { "id": "col_printer", "name": "Printer", "type": "select",
              "options": printer_options },
            { "id": "col_status", "name": "Status", "type": "select",
              "options": ["Success", "Failed"] },
            { "id": "col_status_detail", "name": "Status detail", "type": "text" },
            { "id": "col_start", "name": "Start", "type": "date" },
            { "id": "col_end", "name": "End", "type": "date" },
            { "id": "col_duration_min", "name": "Duration (min)", "type": "number" },
            { "id": "col_filament_m", "name": "Filament (m)", "type": "number" },
        ],
    })
    .to_string()
}

/// Project a Moonraker job into the row-JSON shape `hnotes_database_create_row`
/// expects. Cells absent from the JSON keep their default (empty) values.
fn build_row_json(job: &MoonrakerJob, printer: &Printer) -> String {
    let display_name = job
        .filename
        .rsplit('/')
        .next()
        .unwrap_or(&job.filename)
        .trim_end_matches(".gcode")
        .trim_end_matches(".GCODE")
        .to_string();
    let (status, detail) = map_status(&job.status);

    let mut row = serde_json::Map::new();
    row.insert(
        "col_file".into(),
        serde_json::Value::String(display_name),
    );
    row.insert(
        "col_printer".into(),
        serde_json::Value::String(printer.name.clone()),
    );
    row.insert(
        "col_status".into(),
        serde_json::Value::String(status.to_string()),
    );
    if !detail.is_empty() {
        row.insert(
            "col_status_detail".into(),
            serde_json::Value::String(detail.to_string()),
        );
    }
    if let Some(t) = job.start_time {
        if t > 0.0 {
            row.insert(
                "col_start".into(),
                serde_json::Value::String(unix_to_iso_date(t)),
            );
        }
    }
    if let Some(t) = job.end_time {
        if t > 0.0 {
            row.insert(
                "col_end".into(),
                serde_json::Value::String(unix_to_iso_date(t)),
            );
        }
    }
    if let Some(d) = job.total_duration {
        if d > 0.0 {
            row.insert(
                "col_duration_min".into(),
                serde_json::json!(round1(d / 60.0)),
            );
        }
    }
    if let Some(f) = job.filament_used {
        if f > 0.0 {
            row.insert(
                "col_filament_m".into(),
                serde_json::json!(round2(f / 1000.0)),
            );
        }
    }
    serde_json::Value::Object(row).to_string()
}

fn round1(n: f64) -> f64 {
    (n * 10.0).round() / 10.0
}

fn round2(n: f64) -> f64 {
    (n * 100.0).round() / 100.0
}

/// Format a Unix epoch second as `YYYY-MM-DD` (matches hnotes' date column
/// rendering, which strips time of day). Implemented without `chrono` to
/// keep the WASM binary small. Algorithm: convert seconds → days since
/// 1970-01-01, then walk a Gregorian-calendar tabulation.
fn unix_to_iso_date(epoch_seconds: f64) -> String {
    let secs = epoch_seconds as i64;
    let days = (secs / 86_400) as i32;
    let (y, m, d) = days_to_ymd(days);
    format!("{:04}-{:02}-{:02}", y, m, d)
}

fn is_leap(y: i32) -> bool {
    (y % 4 == 0 && y % 100 != 0) || y % 400 == 0
}

fn days_in_month(y: i32, m: u32) -> u32 {
    match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if is_leap(y) {
                29
            } else {
                28
            }
        }
        _ => 0,
    }
}

fn days_to_ymd(mut days: i32) -> (i32, u32, u32) {
    let mut y = 1970i32;
    loop {
        let year_days = if is_leap(y) { 366 } else { 365 };
        if days < year_days {
            break;
        }
        days -= year_days;
        y += 1;
    }
    let mut m = 1u32;
    loop {
        let mdays = days_in_month(y, m) as i32;
        if days < mdays {
            break;
        }
        days -= mdays;
        m += 1;
    }
    (y, m, (days + 1) as u32)
}

// ── State file ───────────────────────────────────────────────────────────

#[derive(Default)]
struct PrinterState {
    last_job_id: Option<String>,
}

fn state_file_path(db_path: &str) -> String {
    format!("{}-state.json", db_path)
}

#[cfg(target_arch = "wasm32")]
fn load_state(db_path: &str) -> std::collections::BTreeMap<String, PrinterState> {
    let path = state_file_path(db_path);
    let mut buf = vec![0u8; 64 * 1024];
    let n = unsafe {
        hnotes_read_note(
            path.as_ptr(),
            path.len() as i32,
            buf.as_mut_ptr(),
            buf.len() as i32,
        )
    };
    if n <= 0 {
        return Default::default();
    }
    buf.truncate(n as usize);
    let Ok(text) = String::from_utf8(buf) else {
        return Default::default();
    };
    let Ok(parsed): Result<serde_json::Value, _> = serde_json::from_str(&text) else {
        return Default::default();
    };
    let mut out: std::collections::BTreeMap<String, PrinterState> = Default::default();
    if let Some(printers) = parsed.get("printers").and_then(|v| v.as_object()) {
        for (id, val) in printers {
            let last = val
                .get("last_job_id")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            out.insert(
                id.clone(),
                PrinterState {
                    last_job_id: last,
                },
            );
        }
    }
    out
}

#[cfg(target_arch = "wasm32")]
fn save_state(db_path: &str, state: &std::collections::BTreeMap<String, PrinterState>) {
    let mut printers = serde_json::Map::new();
    for (id, ps) in state {
        let mut entry = serde_json::Map::new();
        if let Some(ref last) = ps.last_job_id {
            entry.insert("last_job_id".into(), serde_json::Value::String(last.clone()));
        }
        printers.insert(id.clone(), serde_json::Value::Object(entry));
    }
    let body = serde_json::json!({ "printers": printers }).to_string();
    let path = state_file_path(db_path);
    unsafe {
        hnotes_write_note(
            path.as_ptr(),
            path.len() as i32,
            body.as_ptr(),
            body.len() as i32,
        );
    }
}

// ── Per-printer sync ─────────────────────────────────────────────────────

/// Outcome of a single `fetch_history` call. Carries enough signal so the
/// response string can explain *why* a printer was skipped. `ParseFailed`
/// includes a head-of-body snippet so the operator can see whether
/// Moonraker is returning HTML, an error envelope, or unexpected JSON.
#[cfg(target_arch = "wasm32")]
enum FetchOutcome {
    Ok(Vec<MoonrakerJob>),
    HttpFailed(i32),
    DecodeFailed,
    ParseFailed(String, String),
}

#[cfg(target_arch = "wasm32")]
fn fetch_history(printer: &Printer, limit: usize) -> FetchOutcome {
    let url = format!(
        "{}/server/history/list?limit={}",
        printer.url.trim_end_matches('/'),
        limit,
    );
    let method = "GET";
    let headers = match &printer.api_key {
        Some(k) if !k.is_empty() => format!("Authorization: Token {}", k),
        _ => String::new(),
    };
    // Scale the receive buffer to the request size: a single Moonraker job
    // record runs ~1-2 KB, so `limit * 2KB` plus headroom keeps us out of
    // `RC_ERR_BUFFER_TOO_SMALL` territory. Floor at 256 KB for the small case.
    let buf_size = (limit.saturating_mul(2048)).max(256 * 1024);
    let mut buf = vec![0u8; buf_size];
    let n = unsafe {
        hnotes_http_fetch(
            url.as_ptr(),
            url.len() as i32,
            method.as_ptr(),
            method.len() as i32,
            headers.as_ptr(),
            headers.len() as i32,
            std::ptr::null(),
            0,
            buf.as_mut_ptr(),
            buf.len() as i32,
        )
    };
    if n <= 0 {
        return FetchOutcome::HttpFailed(n);
    }
    buf.truncate(n as usize);
    let text = match String::from_utf8(buf) {
        Ok(t) => t,
        Err(_) => return FetchOutcome::DecodeFailed,
    };
    match serde_json::from_str::<MoonrakerHistoryResp>(&text) {
        Ok(parsed) => FetchOutcome::Ok(parsed.result.jobs),
        Err(e) => {
            let snippet: String = text.chars().take(200).collect();
            FetchOutcome::ParseFailed(snippet, e.to_string())
        }
    }
}

/// Pick the new finished jobs from the Moonraker response. Returns them in
/// **chronological** order (oldest first) so the database rows insert in the
/// order they completed.
fn pick_new_jobs<'a>(jobs: &'a [MoonrakerJob], last_seen: Option<&str>) -> Vec<&'a MoonrakerJob> {
    let mut out: Vec<&MoonrakerJob> = Vec::new();
    for job in jobs {
        if Some(job.job_id.as_str()) == last_seen {
            break;
        }
        if FINISHED_STATES.contains(&job.status.as_str()) {
            out.push(job);
        }
    }
    out.reverse();
    out
}

// ── Entry point ──────────────────────────────────────────────────────────

#[cfg(target_arch = "wasm32")]
#[no_mangle]
pub extern "C" fn handle_request() -> i32 {
    let raw = read_settings();
    let all: std::collections::BTreeMap<String, String> = match serde_json::from_str(&raw) {
        Ok(s) => s,
        Err(_) => return write_response("error: invalid settings"),
    };
    let settings = Settings {
        db_path: all.get("db_path").cloned(),
        printers: all.get("printers").cloned(),
        printers_json: all.get("printers_json").cloned(),
        first_run_limit: all.get("first_run_limit").cloned(),
    };

    let db_path = settings.db_path.unwrap_or_default();
    if db_path.is_empty() {
        return write_response("error: db_path setting missing");
    }
    let printers = match parse_printers(settings.printers.as_deref(), settings.printers_json.as_deref(), &all) {
        Ok(p) => p,
        Err(e) => return write_response(&e),
    };
    if printers.is_empty() {
        return write_response("no printers configured");
    }
    let first_run_limit: usize = settings
        .first_run_limit
        .as_deref()
        .and_then(|s| s.trim().parse().ok())
        .unwrap_or(0);

    // Ensure database exists.
    let exists_rc = unsafe { hnotes_database_exists(db_path.as_ptr(), db_path.len() as i32) };
    if exists_rc == 0 {
        let schema = build_schema_json(&printers);
        let rc = unsafe {
            hnotes_database_create(
                db_path.as_ptr(),
                db_path.len() as i32,
                schema.as_ptr(),
                schema.len() as i32,
            )
        };
        if rc != 0 {
            return write_response("error: hnotes_database_create failed");
        }
    } else if exists_rc < 0 {
        return write_response("error: hnotes_database_exists failed");
    }

    let mut state = load_state(&db_path);
    let mut inserted = 0u32;
    let mut fetch_failed: Vec<String> = Vec::new();
    let mut decode_failed: Vec<String> = Vec::new();
    let mut parse_failed: Vec<String> = Vec::new();
    let mut parse_failed_snippet: Option<String> = None;

    for printer in &printers {
        let entry_first_run = state
            .get(&printer.id)
            .map(|e| e.last_job_id.is_none())
            .unwrap_or(true);
        // On the very first sync for a printer, fetch up to `first_run_limit`
        // historical jobs so the operator can backfill. Subsequent ticks use
        // the standard 50-row window (cheap, plenty for catching up between
        // 60s polls).
        let fetch_limit = if entry_first_run && first_run_limit > 0 {
            first_run_limit
        } else {
            50
        };
        let jobs = match fetch_history(printer, fetch_limit) {
            FetchOutcome::Ok(j) => j,
            FetchOutcome::HttpFailed(rc) => {
                fetch_failed.push(format!("{}(rc={})", printer.name, rc));
                continue;
            }
            FetchOutcome::DecodeFailed => {
                decode_failed.push(printer.name.clone());
                continue;
            }
            FetchOutcome::ParseFailed(snippet, err) => {
                parse_failed.push(format!("{}({})", printer.name, err));
                if parse_failed_snippet.is_none() {
                    parse_failed_snippet = Some(snippet);
                }
                continue;
            }
        };

        let entry = state.entry(printer.id.clone()).or_default();
        if entry.last_job_id.is_none() {
            if first_run_limit > 0 {
                // Backfill: insert every finished job we just fetched,
                // oldest-first so the database rows match completion order.
                let mut historical: Vec<&MoonrakerJob> = jobs
                    .iter()
                    .filter(|j| FINISHED_STATES.contains(&j.status.as_str()))
                    .collect();
                historical.reverse();
                for job in &historical {
                    let row = build_row_json(job, printer);
                    let mut row_id_buf = [0u8; 64];
                    let rc = unsafe {
                        hnotes_database_create_row(
                            db_path.as_ptr(),
                            db_path.len() as i32,
                            row.as_ptr(),
                            row.len() as i32,
                            row_id_buf.as_mut_ptr(),
                            row_id_buf.len() as i32,
                        )
                    };
                    if rc > 0 {
                        inserted += 1;
                    }
                }
            }
            // Bookmark the newest job either way so the next tick only
            // picks up genuinely new work.
            if let Some(newest) = jobs.first() {
                entry.last_job_id = Some(newest.job_id.clone());
            }
            continue;
        }

        let new = pick_new_jobs(&jobs, entry.last_job_id.as_deref());
        for job in &new {
            let row = build_row_json(job, printer);
            let mut row_id_buf = [0u8; 64];
            let rc = unsafe {
                hnotes_database_create_row(
                    db_path.as_ptr(),
                    db_path.len() as i32,
                    row.as_ptr(),
                    row.len() as i32,
                    row_id_buf.as_mut_ptr(),
                    row_id_buf.len() as i32,
                )
            };
            if rc > 0 {
                inserted += 1;
            }
        }
        if let Some(newest) = new.last() {
            entry.last_job_id = Some(newest.job_id.clone());
        }
    }

    save_state(&db_path, &state);

    let mut parts: Vec<String> = Vec::new();
    parts.push(format!("ok: {} new row(s)", inserted));
    if !fetch_failed.is_empty() {
        parts.push(format!("http_failed=[{}]", fetch_failed.join(",")));
    }
    if !decode_failed.is_empty() {
        parts.push(format!("decode_failed=[{}]", decode_failed.join(",")));
    }
    if !parse_failed.is_empty() {
        parts.push(format!("parse_failed=[{}]", parse_failed.join(",")));
        if let Some(s) = parse_failed_snippet {
            parts.push(format!("body_head={:?}", s));
        }
    }
    write_response(&parts.join(" "))
}

/// The printers to poll. hnotes 0.53+ (§81) gives the `printers` list setting
/// with each item's secret `api_key` already filled in. Older configs kept a
/// `printers_json` string and `printer_key:<id>` secrets; those are still read
/// when `printers` is empty.
fn parse_printers(
    printers: Option<&str>,
    printers_json: Option<&str>,
    settings: &std::collections::BTreeMap<String, String>,
) -> Result<Vec<Printer>, String> {
    let list: Vec<Printer> = match printers.map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) => serde_json::from_str(raw).map_err(|_| "error: printers setting invalid".to_string())?,
        None => Vec::new(),
    };
    let list = if list.is_empty() {
        let raw = printers_json.unwrap_or("[]");
        serde_json::from_str(raw).map_err(|_| "error: printers_json invalid".to_string())?
    } else {
        list
    };
    Ok(with_secret_keys(list, settings))
}

/// Fill each printer's API key from the secret setting
/// `printer_key:<printer id>`, keeping a key from `printers_json` (older
/// configs) when there's no secret. Blank keys become `None`.
fn with_secret_keys(
    printers: Vec<Printer>,
    settings: &std::collections::BTreeMap<String, String>,
) -> Vec<Printer> {
    printers
        .into_iter()
        .map(|mut p| {
            if let Some(k) = settings.get(&format!("printer_key:{}", p.id)) {
                p.api_key = Some(k.clone());
            }
            if p.api_key.as_deref().is_some_and(|k| k.trim().is_empty()) {
                p.api_key = None;
            }
            p
        })
        .collect()
}

/// The workspace's settings (`hnotes_get_settings`), or the request body
/// when that is empty (older hosts and callers sent settings as the body).
#[cfg(target_arch = "wasm32")]
fn read_settings() -> String {
    let mut buf = vec![0u8; 64 * 1024];
    let n = unsafe { hnotes_get_settings(buf.as_mut_ptr(), buf.len() as i32) };
    if n > 2 {
        buf.truncate(n as usize);
        if let Ok(s) = String::from_utf8(buf) {
            return s;
        }
    }
    read_body()
}

#[cfg(target_arch = "wasm32")]
fn read_body() -> String {
    let mut buf = vec![0u8; 64 * 1024];
    let n = unsafe { hnotes_get_request_body(buf.as_mut_ptr(), buf.len() as i32) };
    if n <= 0 {
        return String::new();
    }
    buf.truncate(n as usize);
    String::from_utf8(buf).unwrap_or_default()
}

// ── Tests (run on host, not wasm32) ──────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_status_mapping() {
        assert_eq!(map_status("completed"), ("Success", ""));
        assert_eq!(map_status("cancelled"), ("Failed", "cancelled"));
        assert_eq!(map_status("error"), ("Failed", "error"));
        assert_eq!(map_status("klippy_shutdown"), ("Failed", "klippy_shutdown"));
        assert_eq!(map_status("interrupted"), ("Failed", "interrupted"));
        // Anything we don't recognise → Failed with the raw status.
        assert_eq!(map_status("unicorn"), ("Failed", "unicorn"));
    }

    #[test]
    fn test_unix_to_iso_date_known_values() {
        // 1970-01-01 → epoch 0
        assert_eq!(unix_to_iso_date(0.0), "1970-01-01");
        // 2000-01-01 00:00:00 UTC → 946684800
        assert_eq!(unix_to_iso_date(946_684_800.0), "2000-01-01");
        // 2024-02-29 (leap day) 12:00:00 UTC → 1709208000
        assert_eq!(unix_to_iso_date(1_709_208_000.0), "2024-02-29");
        // 2026-05-31 00:00 UTC = day 20604 since epoch → 20604 * 86400.
        assert_eq!(unix_to_iso_date(1_780_185_600.0), "2026-05-31");
    }

    #[test]
    fn test_pick_new_jobs_first_run_returns_all_finished_oldest_first() {
        let jobs = vec![
            j("3", "completed"),
            j("2", "error"),
            j("1", "completed"),
        ];
        // last_seen = None should mean "bookmark only", but pick_new_jobs is
        // the diff helper — for first-run handling the caller does the
        // bookmark check separately. With last_seen=None, all finished jobs
        // come back oldest-first.
        let picked = pick_new_jobs(&jobs, None);
        let ids: Vec<&str> = picked.iter().map(|j| j.job_id.as_str()).collect();
        assert_eq!(ids, vec!["1", "2", "3"]);
    }

    #[test]
    fn test_pick_new_jobs_stops_at_cursor() {
        let jobs = vec![
            j("5", "completed"),
            j("4", "error"),
            j("3", "completed"),
            j("2", "completed"),
        ];
        let picked = pick_new_jobs(&jobs, Some("3"));
        let ids: Vec<&str> = picked.iter().map(|j| j.job_id.as_str()).collect();
        assert_eq!(ids, vec!["4", "5"]);
    }

    #[test]
    fn test_pick_new_jobs_skips_unfinished() {
        let jobs = vec![
            j("3", "in_progress"),
            j("2", "completed"),
            j("1", "completed"),
        ];
        let picked = pick_new_jobs(&jobs, Some("1"));
        let ids: Vec<&str> = picked.iter().map(|j| j.job_id.as_str()).collect();
        // "3" is in_progress (not in FINISHED_STATES) so it must be skipped
        assert_eq!(ids, vec!["2"]);
    }

    #[test]
    fn test_build_row_json_includes_typed_cells() {
        let printer = Printer {
            id: "voron".into(),
            name: "Voron 2.4".into(),
            url: "http://x".into(),
            api_key: None,
        };
        let job = MoonrakerJob {
            job_id: "1".into(),
            filename: "subfolder/benchy.gcode".into(),
            status: "completed".into(),
            start_time: Some(946_684_800.0),
            end_time: Some(946_684_800.0 + 3600.0),
            total_duration: Some(3000.0),
            filament_used: Some(12500.0),
        };
        let row = build_row_json(&job, &printer);
        let v: serde_json::Value = serde_json::from_str(&row).unwrap();
        assert_eq!(v["col_file"], "benchy");
        assert_eq!(v["col_printer"], "Voron 2.4");
        assert_eq!(v["col_status"], "Success");
        assert!(v.get("col_status_detail").is_none(), "no detail on success");
        assert_eq!(v["col_duration_min"], 50.0);
        assert_eq!(v["col_filament_m"], 12.5);
        assert_eq!(v["col_start"], "2000-01-01");
    }

    #[test]
    fn test_build_row_json_failed_carries_detail() {
        let printer = Printer {
            id: "p".into(),
            name: "P".into(),
            url: "http://x".into(),
            api_key: None,
        };
        let job = MoonrakerJob {
            job_id: "1".into(),
            filename: "x.gcode".into(),
            status: "klippy_shutdown".into(),
            start_time: None,
            end_time: None,
            total_duration: None,
            filament_used: None,
        };
        let row = build_row_json(&job, &printer);
        let v: serde_json::Value = serde_json::from_str(&row).unwrap();
        assert_eq!(v["col_status"], "Failed");
        assert_eq!(v["col_status_detail"], "klippy_shutdown");
    }

    #[test]
    fn test_build_schema_json_includes_printer_options() {
        let printers = vec![
            Printer { id: "a".into(), name: "Alpha".into(), url: "http://".into(), api_key: None },
            Printer { id: "b".into(), name: "Beta".into(), url: "http://".into(), api_key: None },
        ];
        let s = build_schema_json(&printers);
        let v: serde_json::Value = serde_json::from_str(&s).unwrap();
        let printer_col = v["columns"].as_array().unwrap().iter()
            .find(|c| c["id"] == "col_printer")
            .unwrap();
        assert_eq!(printer_col["options"][0], "Alpha");
        assert_eq!(printer_col["options"][1], "Beta");
    }

    fn j(id: &str, status: &str) -> MoonrakerJob {
        MoonrakerJob {
            job_id: id.into(),
            filename: format!("{}.gcode", id),
            status: status.into(),
            start_time: None,
            end_time: None,
            total_duration: None,
            filament_used: None,
        }
    }

    #[test]
    fn printer_keys_come_from_secret_settings() {
        let printers = vec![
            Printer { id: "a".into(), name: "A".into(), url: "http://a".into(), api_key: Some("old".into()) },
            Printer { id: "b".into(), name: "B".into(), url: "http://b".into(), api_key: None },
            Printer { id: "c".into(), name: "C".into(), url: "http://c".into(), api_key: Some(" ".into()) },
        ];
        let settings = std::collections::BTreeMap::from([("printer_key:b".to_string(), "kb".to_string())]);
        let out = with_secret_keys(printers, &settings);
        assert_eq!(out[0].api_key.as_deref(), Some("old"));
        assert_eq!(out[1].api_key.as_deref(), Some("kb"));
        assert_eq!(out[2].api_key, None);
    }

    #[test]
    fn printers_list_setting_wins_over_the_older_json() {
        let settings = std::collections::BTreeMap::new();
        let list = r#"[{"id":"p1","name":"Voron","url":"http://v","api_key":"k1"}]"#;
        let old = r#"[{"id":"x","name":"Old","url":"http://o"}]"#;
        let out = parse_printers(Some(list), Some(old), &settings).unwrap();
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].api_key.as_deref(), Some("k1"));
        let out = parse_printers(Some("[]"), Some(old), &settings).unwrap();
        assert_eq!(out[0].name, "Old");
        assert!(parse_printers(Some("{"), None, &settings).is_err());
        assert!(parse_printers(None, None, &settings).unwrap().is_empty());
    }
}
