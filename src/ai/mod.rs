pub mod anthropic;
pub mod conversation;
pub mod manager;
pub mod ollama;
pub mod provider;
pub mod tool_loop;
pub mod tools;

// Only AiManager is referenced from outside the ai module today; the
// provider/conversation/etc. types stay reachable via their submodule
// paths but aren't worth a top-level shortcut.
pub use manager::AiManager;