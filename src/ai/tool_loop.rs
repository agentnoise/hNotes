//! Multi-step tool-call loop for AI chat.
//!
//! `run_tool_loop` drives the model ↔ tool ↔ model feedback cycle within a
//! single chat turn. It owns the initial provider stream and re-enters the
//! provider whenever the model asks for tools, capping iteration depth and
//! total tool calls. The output is a Stream of `LoopOutput::Event` values
//! (forwarded verbatim to the SSE client) terminated by exactly one
//! `LoopOutput::Final` carrying the messages to persist.
//!
//! The loop is decoupled from Axum so it can be exercised with a mock provider
//! in tests.

use crate::ai::conversation::{Message, TokenCount};
use crate::ai::provider::{
    ChatChunk, ChatRequest, ChatStream, Provider, TokenCountFromProvider, ToolCall, ToolResult,
};
use crate::ai::tools;
use crate::search::SearchIndex;
use crate::storage::StorageEngine;
use futures::Stream;
use futures::StreamExt;
use std::path::PathBuf;
use std::sync::Arc;

/// Maximum number of model ↔ tool-execution round-trips per chat turn.
pub const MAX_TOOL_LOOP_ITERATIONS: u32 = 10;

/// Hard cap on total tool invocations across all iterations in a single chat
/// turn. A backstop for the rare case where each iteration calls many tools.
pub const MAX_TOOL_CALLS: u32 = 50;

/// One frame from the tool loop.
///
/// `Event` values are pre-shaped SSE payloads (already JSON-encoded as
/// `serde_json::Value`) — the caller just wraps them in `Event::default().data(...)`.
/// Exactly one `Final` frame is emitted at the end of the stream with the
/// messages that should be persisted to the conversation.
#[derive(Debug, Clone)]
pub enum LoopOutput {
    Event(serde_json::Value),
    Final(ToolLoopResult),
}

/// Outcome of a completed tool loop. The caller stitches `new_messages` onto
/// the conversation it loaded earlier.
#[derive(Debug, Clone, Default)]
pub struct ToolLoopResult {
    /// Assistant + tool exchange messages produced this turn, in order. Append
    /// these to the conversation (after the user's message) before saving.
    pub new_messages: Vec<Message>,
    /// `Some` if the loop terminated because of a safety cap rather than the
    /// model producing a tool-call-free response. Values: `"max_iterations"`
    /// or `"max_tool_calls"`.
    pub loop_aborted_reason: Option<&'static str>,
    /// Latest provider-reported token count, or `None` if none was returned.
    pub cumulative_token_count: Option<TokenCountFromProvider>,
    /// `true` if the last forwarded chunk already carried `done: true`. If
    /// `false`, the caller must emit a synthetic terminal event so the SSE
    /// stream closes cleanly.
    pub last_chunk_was_done: bool,
}

#[derive(Clone)]
pub struct ToolLoopContext {
    pub storage: Arc<StorageEngine>,
    pub search_index: Arc<SearchIndex>,
    pub root_dir: PathBuf,
    pub model: String,
    pub tool_defs: Vec<serde_json::Value>,
    pub options: Option<serde_json::Value>,
    /// §80 — raises plugin events for notes the AI's tools write (`None`
    /// in tests).
    pub events: Option<crate::plugins::runtime::EventBus>,
    /// Re-indexes (tags, search, tasks, embeddings) the notes the AI's tools
    /// write, with the request's `?root=` (`None` in tests).
    pub indexer: Option<(crate::indexing::NoteIndexer, Option<String>)>,
}

/// §80 — the notes a successful AI tool call wrote, with whether each is new.
fn written_notes(result: &ToolResult) -> Vec<(String, bool)> {
    if !result.success {
        return Vec::new();
    }
    let path = || result.result.get("path").and_then(|p| p.as_str()).map(str::to_string);
    match result.name.as_str() {
        "create_note" => path().map(|p| vec![(p, true)]).unwrap_or_default(),
        "update_note" | "update_note_tags" | "update_note_attributes" => {
            path().map(|p| vec![(p, false)]).unwrap_or_default()
        }
        "batch_update_tags" => result
            .result
            .get("updated")
            .and_then(|u| u.as_array())
            .map(|a| a.iter().filter_map(|p| p.as_str()).map(|p| (p.to_string(), false)).collect())
            .unwrap_or_default(),
        _ => Vec::new(),
    }
}

/// Re-index what a tool call wrote, then raise `note.created` /
/// `note.saved` (`source: "ai"`, §80) for it.
async fn emit_written(ctx: &ToolLoopContext, result: &ToolResult) {
    let written = written_notes(result);
    if let Some((indexer, root_query)) = &ctx.indexer {
        for (path, _) in &written {
            indexer.note_written(Some(root_query.clone()), &ctx.root_dir, path).await;
        }
    }
    let Some(bus) = &ctx.events else { return };
    for (path, created) in written {
        let full = ctx.root_dir.join(&path);
        let content = tokio::fs::read_to_string(&full).await.ok();
        let kind = if created { "note.created" } else { "note.saved" };
        let mut event = crate::plugins::runtime::PluginEvent::note(kind, &path).by("ai");
        event.content = content;
        bus.emit(event, &ctx.root_dir);
    }
}

/// Drive the tool loop. Returns a Stream that yields zero or more
/// `LoopOutput::Event` frames followed by exactly one `LoopOutput::Final`.
///
/// `history` is the full message list (system + prior + user) sent to the
/// initial provider call — the loop appends assistant + tool messages to it
/// in-place for subsequent iterations.
pub fn run_tool_loop(
    provider: Box<dyn Provider>,
    initial_stream: ChatStream,
    history: Vec<Message>,
    ctx: ToolLoopContext,
) -> impl Stream<Item = LoopOutput> {
    async_stream::stream! {
        let mut history = history;
        let mut new_messages: Vec<Message> = Vec::new();
        let mut current_stream = Some(initial_stream);
        let mut iteration: u32 = 0;
        let mut total_tool_calls: u32 = 0;
        let mut cumulative_token_count: Option<TokenCountFromProvider> = None;
        let mut loop_aborted_reason: Option<&'static str> = None;
        let mut last_chunk_was_done = false;

        'outer: loop {
            iteration += 1;
            let mut iter_content = String::new();
            let mut iter_tool_calls: Option<Vec<ToolCall>> = None;
            let mut iter_token_count: Option<TokenCountFromProvider> = None;

            let stream = match current_stream.take() {
                Some(s) => s,
                None => break 'outer,
            };

            let mut stream = std::pin::pin!(stream);
            while let Some(result) = stream.next().await {
                match result {
                    Ok(chunk) => {
                        if !chunk.content.is_empty() {
                            iter_content.push_str(&chunk.content);
                        }
                        if let Some(tc) = chunk.tool_calls.clone() {
                            iter_tool_calls = Some(tc);
                        }
                        if let Some(tc) = chunk.token_count.clone() {
                            iter_token_count = Some(tc);
                        }

                        // Mask the provider's done:true when tool_calls were
                        // emitted in the same (or earlier) chunk — we'll be
                        // looping back for follow-up output and the client
                        // shouldn't close its SSE reader yet.
                        let will_loop = chunk.done
                            && (iter_tool_calls.is_some() || chunk.tool_calls.is_some());
                        let forwarded = if will_loop {
                            ChatChunk { done: false, ..chunk.clone() }
                        } else {
                            chunk.clone()
                        };
                        last_chunk_was_done = forwarded.done;

                        let json_val = serde_json::to_value(&forwarded).unwrap_or_else(|e| {
                            serde_json::json!({ "error": e.to_string() })
                        });
                        yield LoopOutput::Event(json_val);

                        if chunk.done {
                            break;
                        }
                    }
                    Err(e) => {
                        let err = serde_json::json!({
                            "error": e.to_string(),
                            "done": true,
                        });
                        yield LoopOutput::Event(err);
                        yield LoopOutput::Final(ToolLoopResult {
                            new_messages,
                            loop_aborted_reason: Some("provider_error"),
                            cumulative_token_count,
                            last_chunk_was_done: true,
                        });
                        return;
                    }
                }
            }

            if let Some(ref tc) = iter_token_count {
                cumulative_token_count = Some(tc.clone());
            }

            let tool_calls = match iter_tool_calls.take() {
                Some(tc) if !tc.is_empty() => tc,
                _ => {
                    // Final response — no tools requested.
                    new_messages.push(Message {
                        role: "assistant".to_string(),
                        content: iter_content,
                        token_count: iter_token_count.as_ref().map(|tc| TokenCount {
                            prompt: tc.prompt.unwrap_or(0),
                            completion: tc.completion.unwrap_or(0),
                        }),
                        context_notes: None,
                        tool_calls: None,
                        tool_call_id: None,
                        tool_results: None,
                    });
                    break 'outer;
                }
            };

            // Synthesize tool_call_ids where the provider didn't supply them
            // so role:"tool" result messages can be matched back.
            let tool_calls_with_ids: Vec<ToolCall> = tool_calls
                .iter()
                .enumerate()
                .map(|(idx, tc)| ToolCall {
                    id: Some(tc.id.clone().unwrap_or_else(|| {
                        format!("{}_{}_{}", tc.function.name, iteration, idx)
                    })),
                    function: tc.function.clone(),
                })
                .collect();

            let new_total = total_tool_calls.saturating_add(tool_calls_with_ids.len() as u32);
            if new_total > MAX_TOOL_CALLS {
                new_messages.push(Message {
                    role: "assistant".to_string(),
                    content: iter_content,
                    token_count: iter_token_count.as_ref().map(|tc| TokenCount {
                        prompt: tc.prompt.unwrap_or(0),
                        completion: tc.completion.unwrap_or(0),
                    }),
                    context_notes: None,
                    tool_calls: Some(tool_calls_with_ids.clone()),
                    tool_call_id: None,
                    tool_results: None,
                });
                loop_aborted_reason = Some("max_tool_calls");
                break 'outer;
            }
            total_tool_calls = new_total;

            // Execute each tool. Errors surface as ToolResult{success:false}
            // so the model can read them and adapt next iteration.
            let mut tool_results: Vec<ToolResult> = Vec::with_capacity(tool_calls_with_ids.len());
            for tc in &tool_calls_with_ids {
                let result = tools::execute_tool(
                    tc,
                    &ctx.storage,
                    &ctx.search_index,
                    Some(&ctx.root_dir),
                )
                .await;
                emit_written(&ctx, &result).await;
                tool_results.push(result);
            }

            yield LoopOutput::Event(serde_json::json!({
                "role": "assistant",
                "content": "",
                "done": false,
                "tool_results": tool_results,
            }));

            let assistant_msg = Message {
                role: "assistant".to_string(),
                content: iter_content,
                token_count: iter_token_count.as_ref().map(|tc| TokenCount {
                    prompt: tc.prompt.unwrap_or(0),
                    completion: tc.completion.unwrap_or(0),
                }),
                context_notes: None,
                tool_calls: Some(tool_calls_with_ids.clone()),
                tool_call_id: None,
                tool_results: None,
            };
            new_messages.push(assistant_msg.clone());
            history.push(assistant_msg);

            for (tc, tr) in tool_calls_with_ids.iter().zip(tool_results.iter()) {
                let tool_msg = Message {
                    role: "tool".to_string(),
                    content: serde_json::to_string(&tr.result).unwrap_or_else(|_| "{}".to_string()),
                    token_count: None,
                    context_notes: None,
                    tool_calls: None,
                    tool_call_id: tc.id.clone(),
                    tool_results: Some(vec![tr.clone()]),
                };
                new_messages.push(tool_msg.clone());
                history.push(tool_msg);
            }

            if iteration >= MAX_TOOL_LOOP_ITERATIONS {
                loop_aborted_reason = Some("max_iterations");
                break 'outer;
            }

            let next_request = ChatRequest {
                model: ctx.model.clone(),
                messages: history.clone(),
                tools: Some(ctx.tool_defs.clone()),
                options: ctx.options.clone(),
            };
            match provider.chat_stream(next_request).await {
                Ok(s) => current_stream = Some(s),
                Err(e) => {
                    yield LoopOutput::Event(serde_json::json!({
                        "error": format!("Follow-up chat failed: {}", e),
                        "done": true,
                    }));
                    yield LoopOutput::Final(ToolLoopResult {
                        new_messages,
                        loop_aborted_reason: Some("provider_error"),
                        cumulative_token_count,
                        last_chunk_was_done: true,
                    });
                    return;
                }
            }
        }

        yield LoopOutput::Final(ToolLoopResult {
            new_messages,
            loop_aborted_reason,
            cumulative_token_count,
            last_chunk_was_done,
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::provider::{
        ChatStream, CompletionRequest, CompletionResponse, ModelInfo, ProviderError, ProviderResult,
        ToolCallFunction,
    };
    use futures::stream;
    use std::pin::Pin;
    use std::sync::Mutex;
    use tempfile::TempDir;

    /// Test double that returns a queue of pre-scripted responses to
    /// `chat_stream`. Each response is `Vec<ChatChunk>` — the chunks the
    /// "provider" should emit before terminating the stream.
    #[derive(Clone)]
    struct MockProvider {
        responses: Arc<Mutex<Vec<Vec<ChatChunk>>>>,
        chat_call_count: Arc<Mutex<usize>>,
    }

    impl MockProvider {
        fn new(responses: Vec<Vec<ChatChunk>>) -> Self {
            Self {
                responses: Arc::new(Mutex::new(responses)),
                chat_call_count: Arc::new(Mutex::new(0)),
            }
        }

        fn chat_calls(&self) -> usize {
            *self.chat_call_count.lock().unwrap()
        }
    }

    impl Provider for MockProvider {
        fn list_models(
            &self,
        ) -> Pin<Box<dyn std::future::Future<Output = ProviderResult<Vec<ModelInfo>>> + Send + '_>>
        {
            Box::pin(async { Ok(Vec::new()) })
        }

        fn chat_stream(
            &self,
            _request: ChatRequest,
        ) -> Pin<Box<dyn std::future::Future<Output = ProviderResult<ChatStream>> + Send + '_>>
        {
            let responses = self.responses.clone();
            let call_count = self.chat_call_count.clone();
            Box::pin(async move {
                *call_count.lock().unwrap() += 1;
                let mut queue = responses.lock().unwrap();
                if queue.is_empty() {
                    return Err(ProviderError::Other(
                        "MockProvider: ran out of scripted responses".into(),
                    ));
                }
                let chunks = queue.remove(0);
                let chunk_stream = stream::iter(chunks.into_iter().map(Ok));
                let chat: ChatStream = Box::pin(chunk_stream);
                Ok(chat)
            })
        }

        fn complete(
            &self,
            _request: CompletionRequest,
        ) -> Pin<Box<dyn std::future::Future<Output = ProviderResult<CompletionResponse>> + Send + '_>>
        {
            Box::pin(async {
                Err(ProviderError::Other(
                    "MockProvider: complete() not implemented".into(),
                ))
            })
        }

        fn embed(
            &self,
            _model: &str,
            _texts: &[String],
        ) -> Pin<Box<dyn std::future::Future<Output = ProviderResult<Vec<Vec<f32>>>> + Send + '_>>
        {
            Box::pin(async {
                Err(ProviderError::Other(
                    "MockProvider: embed() not implemented".into(),
                ))
            })
        }
    }

    fn text_chunk(content: &str, done: bool) -> ChatChunk {
        ChatChunk {
            role: "assistant".to_string(),
            content: content.to_string(),
            thinking: String::new(),
            done,
            tool_calls: None,
            tool_results: None,
            token_count: if done {
                Some(TokenCountFromProvider {
                    prompt: Some(10),
                    completion: Some(5),
                })
            } else {
                None
            },
        }
    }

    fn tool_call_chunk(name: &str, args: serde_json::Value) -> ChatChunk {
        ChatChunk {
            role: "assistant".to_string(),
            content: String::new(),
            thinking: String::new(),
            done: true,
            tool_calls: Some(vec![ToolCall {
                id: None,
                function: ToolCallFunction {
                    name: name.to_string(),
                    arguments: args,
                },
            }]),
            tool_results: None,
            token_count: Some(TokenCountFromProvider {
                prompt: Some(10),
                completion: Some(2),
            }),
        }
    }

    fn make_ctx() -> (TempDir, ToolLoopContext) {
        let tmp = TempDir::new().unwrap();
        let storage = Arc::new(StorageEngine::new(tmp.path().to_path_buf()));
        let search_index = Arc::new(SearchIndex::new());
        let ctx = ToolLoopContext {
            storage,
            search_index,
            root_dir: tmp.path().to_path_buf(),
            model: "test-model".to_string(),
            tool_defs: tools::tool_definitions(),
            options: None,
            events: None,
            indexer: None,
        };
        (tmp, ctx)
    }

    async fn drain(stream: impl Stream<Item = LoopOutput>) -> (Vec<serde_json::Value>, ToolLoopResult) {
        let outputs: Vec<LoopOutput> = Box::pin(stream).collect().await;
        let mut events = Vec::new();
        let mut final_result = None;
        for o in outputs {
            match o {
                LoopOutput::Event(v) => events.push(v),
                LoopOutput::Final(r) => final_result = Some(r),
            }
        }
        (
            events,
            final_result.expect("tool loop must always emit a Final frame"),
        )
    }

    #[tokio::test]
    async fn loop_terminates_immediately_on_plain_text_response() {
        let mock = MockProvider::new(vec![vec![
            text_chunk("Hi", false),
            text_chunk(" there!", true),
        ]]);
        let initial = mock.chat_stream(ChatRequest {
            model: "test".into(),
            messages: vec![],
            tools: None,
            options: None,
        }).await.unwrap();
        let (_tmp, ctx) = make_ctx();
        let provider: Box<dyn Provider> = Box::new(mock.clone());

        let (events, result) = drain(run_tool_loop(provider, initial, vec![], ctx)).await;

        assert_eq!(mock.chat_calls(), 1, "should make exactly one provider call");
        assert_eq!(result.new_messages.len(), 1);
        assert_eq!(result.new_messages[0].role, "assistant");
        assert_eq!(result.new_messages[0].content, "Hi there!");
        assert!(result.loop_aborted_reason.is_none());
        assert!(result.last_chunk_was_done);
        // Last forwarded event must carry done:true.
        let last = events.last().expect("at least one event");
        assert_eq!(last["done"], serde_json::Value::Bool(true));
    }

    #[tokio::test]
    async fn loop_executes_tool_then_returns_final_text() {
        // Round 1: model asks for create_note. Round 2: model responds with text.
        let mock = MockProvider::new(vec![
            vec![tool_call_chunk(
                "create_note",
                serde_json::json!({"path": "test.md", "content": "hello"}),
            )],
            vec![text_chunk("Done", true)],
        ]);
        let initial = mock.chat_stream(ChatRequest {
            model: "test".into(),
            messages: vec![],
            tools: None,
            options: None,
        }).await.unwrap();
        let (_tmp, ctx) = make_ctx();
        let provider: Box<dyn Provider> = Box::new(mock.clone());

        let (events, result) = drain(run_tool_loop(provider, initial, vec![], ctx)).await;

        assert_eq!(mock.chat_calls(), 2, "two provider calls: initial + follow-up");
        // Expect: forwarded-tool-call-chunk, tool_results event, follow-up text chunk
        let tool_results_event = events.iter().find(|v| v.get("tool_results").is_some());
        assert!(tool_results_event.is_some(), "tool_results event expected");

        // new_messages = assistant(tool_calls) + tool result msg + final assistant text
        assert_eq!(result.new_messages.len(), 3);
        assert_eq!(result.new_messages[0].role, "assistant");
        assert!(result.new_messages[0].tool_calls.is_some());
        assert_eq!(result.new_messages[1].role, "tool");
        assert!(result.new_messages[1].tool_call_id.is_some());
        assert_eq!(result.new_messages[2].role, "assistant");
        assert_eq!(result.new_messages[2].content, "Done");
        assert!(result.loop_aborted_reason.is_none());
    }

    #[tokio::test]
    async fn notes_written_by_tools_are_indexed_under_the_workspace_key() {
        let mock = MockProvider::new(vec![
            vec![tool_call_chunk(
                "create_note",
                serde_json::json!({"path": "plans/kiln.md", "content": "---\ntags: [pottery]\n---\nFire the zirconium glaze\n\n- [ ] buy cones\n"}),
            )],
            vec![text_chunk("Done", true)],
        ]);
        let initial = mock.chat_stream(ChatRequest { model: "test".into(), messages: vec![], tools: None, options: None }).await.unwrap();
        let (tmp, mut ctx) = make_ctx();
        std::fs::create_dir_all(tmp.path().join("plans")).unwrap();
        let tag_index = Arc::new(tokio::sync::RwLock::new(crate::tags::TagIndex::new()));
        let root = tmp.path().to_string_lossy().to_string();
        let indexer = crate::indexing::NoteIndexer::new(
            tag_index.clone(),
            ctx.search_index.clone(),
            crate::workspaces::WorkspaceManager::from_config(tmp.path().to_path_buf(), Default::default()),
            crate::ai::AiManager::from_config(tmp.path().to_path_buf(), Default::default()),
            tmp.path().join("data-root"),
        );
        ctx.indexer = Some((indexer, Some(root.clone())));
        let search = ctx.search_index.clone();
        let provider: Box<dyn Provider> = Box::new(mock);

        drain(run_tool_loop(provider, initial, vec![], ctx)).await;

        let key = format!("{root}/plans/kiln.md");
        let tagged: Vec<String> = tag_index.read().await.notes_for_tag("pottery").into_iter().map(|n| n.path).collect();
        assert_eq!(tagged, vec![key.clone()]);
        let hits = search.search("zirconium", Some(&root), 10);
        assert_eq!(hits.iter().map(|h| h.path.clone()).collect::<Vec<_>>(), vec![key]);
        let conn = rusqlite::Connection::open(crate::tasks::sidecar_path_for_root(tmp.path())).unwrap();
        let open: i64 = conn
            .query_row("SELECT COUNT(*) FROM tasks WHERE path = 'plans/kiln.md' AND done = 0", [], |r| r.get(0))
            .unwrap();
        assert_eq!(open, 1);
    }

    #[tokio::test]
    async fn loop_stops_at_max_iterations() {
        // 11 rounds of tool calls — should stop at iteration 10.
        let mut scripts: Vec<Vec<ChatChunk>> = (0..15)
            .map(|_| vec![tool_call_chunk("search_workspace", serde_json::json!({"query": "x"}))])
            .collect();
        // The very last round won't be reached.
        scripts.push(vec![text_chunk("final", true)]);
        let mock = MockProvider::new(scripts);
        let initial = mock.chat_stream(ChatRequest {
            model: "test".into(),
            messages: vec![],
            tools: None,
            options: None,
        }).await.unwrap();
        let (_tmp, ctx) = make_ctx();
        let provider: Box<dyn Provider> = Box::new(mock.clone());

        let (_events, result) = drain(run_tool_loop(provider, initial, vec![], ctx)).await;

        // We made the initial call + at most (MAX_TOOL_LOOP_ITERATIONS - 1)
        // follow-up calls before aborting on iteration N == MAX.
        assert_eq!(mock.chat_calls() as u32, MAX_TOOL_LOOP_ITERATIONS);
        assert_eq!(result.loop_aborted_reason, Some("max_iterations"));
    }

    #[tokio::test]
    async fn loop_stops_at_max_tool_calls() {
        // Each round returns many tool calls. We hit MAX_TOOL_CALLS quickly.
        let many_calls = (0..(MAX_TOOL_CALLS as usize + 1))
            .map(|i| ToolCall {
                id: None,
                function: ToolCallFunction {
                    name: "search_workspace".to_string(),
                    arguments: serde_json::json!({"query": format!("q{}", i)}),
                },
            })
            .collect::<Vec<_>>();
        let big_chunk = ChatChunk {
            role: "assistant".to_string(),
            content: String::new(),
            thinking: String::new(),
            done: true,
            tool_calls: Some(many_calls),
            tool_results: None,
            token_count: None,
        };
        let mock = MockProvider::new(vec![vec![big_chunk]]);
        let initial = mock.chat_stream(ChatRequest {
            model: "test".into(),
            messages: vec![],
            tools: None,
            options: None,
        }).await.unwrap();
        let (_tmp, ctx) = make_ctx();
        let provider: Box<dyn Provider> = Box::new(mock);

        let (_events, result) = drain(run_tool_loop(provider, initial, vec![], ctx)).await;

        assert_eq!(result.loop_aborted_reason, Some("max_tool_calls"));
    }

    #[tokio::test]
    async fn tool_failure_is_serialized_into_tool_message_content() {
        // Ask the model to "create" a note with a path traversal — execute_tool
        // returns success=false. Then the model returns final text.
        let mock = MockProvider::new(vec![
            vec![tool_call_chunk(
                "create_note",
                serde_json::json!({"path": "../etc/passwd", "content": "x"}),
            )],
            vec![text_chunk("Sorry, that's not allowed.", true)],
        ]);
        let initial = mock.chat_stream(ChatRequest {
            model: "test".into(),
            messages: vec![],
            tools: None,
            options: None,
        }).await.unwrap();
        let (_tmp, ctx) = make_ctx();
        let provider: Box<dyn Provider> = Box::new(mock);

        let (events, result) = drain(run_tool_loop(provider, initial, vec![], ctx)).await;

        let tool_msg = result
            .new_messages
            .iter()
            .find(|m| m.role == "tool")
            .expect("a tool result message");
        // The tool message content carries the error object so the model can read it.
        assert!(
            tool_msg.content.contains("error") || tool_msg.content.contains("traversal"),
            "tool message content should carry the error: {}",
            tool_msg.content
        );
        let tool_results_event = events.iter().find(|v| v.get("tool_results").is_some()).unwrap();
        let arr = tool_results_event["tool_results"].as_array().unwrap();
        assert_eq!(arr[0]["success"], serde_json::Value::Bool(false));
    }

    #[test]
    fn message_serde_back_compat_without_tool_fields() {
        // A conversation file saved before the tool-loop changes won't have
        // `tool_call_id` or `tool_results`. Deserializing must still succeed.
        let json = r#"{
            "role": "assistant",
            "content": "Hello"
        }"#;
        let m: Message = serde_json::from_str(json).expect("deserialize old message format");
        assert_eq!(m.role, "assistant");
        assert!(m.tool_call_id.is_none());
        assert!(m.tool_results.is_none());
        assert!(m.tool_calls.is_none());
    }

    #[test]
    fn message_serde_round_trip_with_tool_fields() {
        let m = Message {
            role: "tool".to_string(),
            content: "{\"ok\":true}".to_string(),
            token_count: None,
            context_notes: None,
            tool_calls: None,
            tool_call_id: Some("create_note_0".to_string()),
            tool_results: Some(vec![ToolResult {
                name: "create_note".to_string(),
                success: true,
                result: serde_json::json!({"path": "x.md"}),
            }]),
        };
        let s = serde_json::to_string(&m).unwrap();
        let back: Message = serde_json::from_str(&s).unwrap();
        assert_eq!(back.tool_call_id.as_deref(), Some("create_note_0"));
        assert_eq!(back.tool_results.as_ref().unwrap().len(), 1);
    }

    #[test]
    fn tool_call_id_synthesis_format() {
        // Sanity-check the synthesis pattern used in the loop: `{name}_{iter}_{idx}`.
        // The format is reproduced here from the loop body — if the loop's
        // format changes, this test must change too.
        let name = "create_note";
        let iter = 3u32;
        let idx = 0usize;
        let synth = format!("{}_{}_{}", name, iter, idx);
        assert_eq!(synth, "create_note_3_0");
    }

    #[test]
    fn written_notes_reads_each_write_tools_result() {
        let r = |name: &str, success: bool, result: serde_json::Value| ToolResult { name: name.into(), success, result };
        assert_eq!(written_notes(&r("create_note", true, serde_json::json!({"path": "a.md"}))), vec![("a.md".to_string(), true)]);
        assert_eq!(written_notes(&r("update_note_tags", true, serde_json::json!({"path": "b.md"}))), vec![("b.md".to_string(), false)]);
        assert_eq!(
            written_notes(&r("batch_update_tags", true, serde_json::json!({"updated": ["c.md", "d.md"], "failed": [], "skipped": ["e.md"]}))),
            vec![("c.md".to_string(), false), ("d.md".to_string(), false)]
        );
        assert!(written_notes(&r("create_note", false, serde_json::json!({"error": "x"}))).is_empty());
        assert!(written_notes(&r("search_workspace", true, serde_json::json!({"path": "a.md"}))).is_empty());
    }
}
