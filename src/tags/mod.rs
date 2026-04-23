/// Tag extraction and indexing module.
///
/// Provides tag extraction from markdown content and an in-memory
/// tag index for efficient tag-based queries.

pub mod extractor;
pub mod index;

pub use index::{TagIndex, TagCount, NoteInfo, collect_md_contents};
