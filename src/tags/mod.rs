/// Tag extraction and indexing module.
///
/// Provides tag extraction from markdown content and an in-memory
/// tag index for efficient tag-based queries.
pub mod extractor;
pub mod index;

pub use index::{collect_md_contents, path_to_title, NoteInfo, TagCount, TagIndex};
