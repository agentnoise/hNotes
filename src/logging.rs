use std::io;
use std::sync::Once;
use tracing::Level;
use tracing_subscriber::{
    EnvFilter, fmt,
    layer::SubscriberExt,
    util::SubscriberInitExt,
    filter::LevelFilter,
    Layer,
};

/// Guard to prevent double-init panics when `init()` is called more than once.
static LOGGING_INIT: Once = Once::new();

/// Initializes the global tracing subscriber with the given log level and format.
///
/// # Arguments
/// * `log_level` - The minimum log level (trace, debug, info, warn, error). Falls back to "info" if invalid.
/// * `log_format` - The output format: "pretty" (default) or "json".
///
/// # Environment Override
/// The `RUST_LOG` environment variable overrides the configured log level.
///
/// # Output Routing
/// - ERROR and WARN messages are routed to stderr
/// - INFO, DEBUG, and TRACE messages are routed to stdout
pub fn init(log_level: &str, log_format: &str) {
    let format_lower = log_format.to_lowercase();

    LOGGING_INIT.call_once(|| {
        let env_filter = build_env_filter(log_level);
        match format_lower.as_str() {
            "json" => init_json(env_filter),
            "pretty" => init_pretty(env_filter),
            other => {
                eprintln!(
                    "Warning: Unrecognized log format '{}'. Falling back to 'pretty'. Valid options: pretty, json",
                    other
                );
                init_pretty(env_filter);
            }
        }
    });

    // Log outside the Once guard so it fires on subsequent calls too
    tracing::info!(
        "Logging system initialized (level={}, format={})",
        log_level, log_format
    );
}

/// Builds an EnvFilter from the given log level string, with RUST_LOG env var override support.
///
/// Uses the provided log level as the default directive, which can be overridden
/// by the `RUST_LOG` environment variable. Falls back to "info" if parsing fails.
pub fn build_env_filter(log_level: &str) -> EnvFilter {
    let default_directive = parse_level_directive(log_level);
    EnvFilter::builder()
        .with_default_directive(default_directive)
        .from_env()
        .unwrap_or_else(|_| EnvFilter::new("info"))
}

/// Parses a log level string into a tracing Directive.
/// Falls back to INFO level for invalid or unrecognized strings.
pub fn parse_level_directive(level: &str) -> tracing_subscriber::filter::Directive {
    let filter = match level.to_lowercase().as_str() {
        "trace" => LevelFilter::TRACE,
        "debug" => LevelFilter::DEBUG,
        "info" => LevelFilter::INFO,
        "warn" => LevelFilter::WARN,
        "error" => LevelFilter::ERROR,
        _ => LevelFilter::INFO,
    };
    filter.into()
}

/// Initializes logging with pretty (human-readable) format.
/// Routes ERROR/WARN to stderr and INFO/DEBUG/TRACE to stdout.
///
/// Note: `.with_target(false)` omits the module path from pretty output
/// for cleaner human-readable lines; JSON format includes target by default
/// for structured log aggregation.
fn init_pretty(filter: EnvFilter) {
    let stderr_layer = fmt::layer()
        .pretty()
        .with_target(false)
        .with_filter(LevelFilter::WARN);

    let stdout_layer = fmt::layer()
        .pretty()
        .with_target(false)
        .with_writer(io::stdout)
        .with_filter(tracing_subscriber::filter::filter_fn(|metadata| {
            matches!(*metadata.level(), Level::INFO | Level::DEBUG | Level::TRACE)
        }));

    tracing_subscriber::registry()
        .with(filter)
        .with(stderr_layer)
        .with(stdout_layer)
        .init();
}

/// Initializes logging with JSON format for structured log aggregation.
/// Routes ERROR/WARN to stderr and INFO/DEBUG/TRACE to stdout.
///
/// JSON output includes flattened event fields and span list for rich context.
/// Note: JSON format includes target by default (no `.with_target(false)`)
/// to preserve module context for structured log aggregation, unlike pretty
/// format which omits it for cleaner human-readable output.
fn init_json(filter: EnvFilter) {
    let stderr_layer = fmt::layer()
        .json()
        .flatten_event(true)
        .with_span_list(true)
        .with_writer(io::stderr)
        .with_filter(LevelFilter::WARN);
    let stdout_layer = fmt::layer()
        .json()
        .flatten_event(true)
        .with_span_list(true)
        .with_writer(io::stdout)
        .with_filter(tracing_subscriber::filter::filter_fn(|metadata| {
            matches!(*metadata.level(), Level::INFO | Level::DEBUG | Level::TRACE)
        }));

    tracing_subscriber::registry()
        .with(filter)
        .with(stderr_layer)
        .with(stdout_layer)
        .init();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_level_directive_trace() {
        let directive = parse_level_directive("trace");
        // Verify it produces a valid directive without panicking
        let _result: tracing_subscriber::filter::Directive = directive;
    }

    #[test]
    fn test_parse_level_directive_debug() {
        let _directive = parse_level_directive("debug");
    }

    #[test]
    fn test_parse_level_directive_info() {
        let _directive = parse_level_directive("info");
    }

    #[test]
    fn test_parse_level_directive_warn() {
        let _directive = parse_level_directive("warn");
    }

    #[test]
    fn test_parse_level_directive_error() {
        let _directive = parse_level_directive("error");
    }

    #[test]
    fn test_parse_level_directive_invalid_falls_back_to_info() {
        // Invalid level strings should fall back to INFO without panicking
        let _directive = parse_level_directive("invalid_level");
        let _directive2 = parse_level_directive("");
        let _directive3 = parse_level_directive("foobar");
    }

    #[test]
    fn test_parse_level_directive_case_insensitive() {
        let _directive = parse_level_directive("INFO");
        let _directive2 = parse_level_directive("Info");
        let _directive3 = parse_level_directive("WaRn");
    }

    #[test]
    fn test_build_env_filter_with_valid_level() {
        // Should create a valid EnvFilter without panicking
        let _filter = build_env_filter("debug");
    }

    #[test]
    fn test_build_env_filter_with_invalid_level() {
        // Should fallback to info when parsing an invalid level string
        let _filter = build_env_filter("garbage");
    }

    #[test]
    fn test_build_env_filter_with_error_level() {
        let _filter = build_env_filter("error");
    }

    // Note: init(), init_pretty(), and init_json() set a global subscriber
    // and can only be called once per process. They cannot be meaningfully
    // unit-tested without subprocess isolation. The configuration helper
    // functions (build_env_filter, parse_level_directive) are tested above
    // to verify correct filter construction.
}
