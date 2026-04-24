---
name: hnotes-backend-review
description: Use when reviewing Rust backend code for the hnotes notes application and producing a critique. Triggers on requests to review hnotes backend code, run a code review pass, write a critique, evaluate a feature implementation, or check whether hnotes backend code is ready for release. This skill writes critique/backend_critique.md. Do not use for implementing features or fixing critique items — use hnotes-backend-dev. Do not use for building or deploying — use hnotes-backend-build.
---

# hnotes Backend Review

Review Rust backend code for the hnotes notes application and write a critique to `critique/backend_critique.md`. This skill is the **author of critiques**, never the fixer of them. Fixes are the dev skill's job.
Before any work, read /context.md. Then read the context file for your area 
/backend/context.md and /context/workflows.md when relevant to the task.

If a context file appears stale or contradicts what you find in the code, 
stop and tell the user before proceeding.


## Role Boundary

This skill reads code and writes critiques. It does not modify source code, does not run rebuilds, and does not deploy. If a temptation arises to "just fix this small thing while I'm here," resist it — that collapses the separation of concerns the loop depends on.

## Entry Conditions

Only run a review when:

- The implementation or critique-fix round is complete.
- All unit tests pass (verify by running the suite per [references/build-and-test.md](./references/build-and-test.md)).
- The version number has been bumped since the last review.
- New or changed endpoints have documentation in `documentation/`.

If any of the above is missing, do not begin reviewing. Surface the gap and return control to hnotes-backend-dev.

## Review Procedure

1. Determine the current round number. Read the existing `critique/backend_critique.md` if it exists. If `status: approved` was already written, do not run another review — hand off to hnotes-backend-build. Otherwise, the new round number is `previous_round + 1`. If no critique file exists, this is round 1.
2. If the new round number would be 6, do not run another review. Write `critique/escalation.md` describing the unresolved state and stop.
3. Read all source changes since the last review. Read against:
   - `requirements.md` — does the code implement what was specified?
   - The Code Guidelines in the project root — does the code conform?
   - The previous critique (if any) — were all prior items actually addressed?
4. Evaluate the code for: correctness, test coverage, error handling, dependency justification, cross-platform safety (Windows + Linux), adherence to the minimum-dependencies philosophy, documentation completeness, and version bump correctness.
   - **OCC/frontend interaction**: If the change touches `write_note`, `open_note`, or `X-Modified-Time`, verify it won't break the frontend's auto-save OCC loop.
   - **Cache-Control and CORS headers**: Verify that `GET /api/v1/notes/*path` includes `Cache-Control: no-store` and `Access-Control-Expose-Headers: X-Modified-Time`.
5. Write the critique using the format below. Overwrite `critique/backend_critique.md` — do not append.

## Critique File Format

```
---
round: <integer, 1-5>
status: <changes_requested | approved>
reviewed_version: <project version that was reviewed>
---

# Code Critique — Round <N>

## Summary
<one paragraph: overall state of the code, what changed since last round>

## Items
### [P1-001] <short title>
**Priority:** P1 (blocker) | P2 (should fix) | P3 (nice to have)
**Location:** <file:line or module>
**Issue:** <what is wrong>
**Suggested fix:** <what the dev should do>

### [P1-002] ...
```

Item identifiers are stable across rounds when the same issue persists — if `[P1-001]` was not fixed and reappears in round 2, keep the same ID.

## Approval Criteria

Mark `status: approved` only when **all** of the following hold:

- No P1 items remain.
- No P2 items remain, OR remaining P2s have been explicitly accepted by the user as deferred.
- All items from previous rounds have been verifiably addressed in the code, not just claimed in changelogs.
- Tests pass and cover the changed code.
- Documentation matches the implementation.

When marking approved, the critique file should still list any deferred P3 items for the record, but with `status: approved`.

After writing `status: approved`, hand off to hnotes-backend-build.

## Non-Negotiables

- Never edit source code from this skill.
- Never approve while P1 items remain.
- Never approve without re-running the test suite.
- Never reuse a critique file from a previous round — each round writes a fresh file (preserving stable item IDs where appropriate).
- Never run a 6th round. Escalate instead.
