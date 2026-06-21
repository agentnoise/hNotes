/**
 * API client — sends a `ClipRequest` to the hnotes backend.
 *
 * Wire format per the web-clipper plugin:
 *   POST {endpoint}/api/v1/plugins/web-clipper/clip?workspace=<uuid>
 *   Authorization: Bearer {apiKey}
 *   Content-Type: application/json
 *   Body: ClipRequest
 *
 * The `?workspace=<uuid>` query parameter tells the server to dispatch
 * the plugin call against the named workspace's root_path. This is
 * what makes the note actually land in the user's workspace folder —
 * without it the server falls back to the global data dir and the
 * clip silently writes to the wrong place.
 *
 * The endpoint must be configured in Options. CORS for the browser
 * extension is allowed via the `cors_extension_ids` config field on
 * the server.
 */

import type { ClipRequest, ClipResponse } from "./types";

/** Categorizes a clip failure so the popup can show an actionable
 *  message rather than a generic "Error (500)" string. */
export type ClipErrorKind =
  | "network" // fetch() threw — server unreachable, DNS, CORS
  | "config" // 4xx: bad request, unauthenticated, missing workspace
  | "server" // 5xx: server bug, plugin crashed
  | "unknown"; // anything else

export class ClipError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly kind: ClipErrorKind,
    public readonly serverPath?: string,
  ) {
    super(message);
    this.name = "ClipError";
  }
}

/** Send a clip request. Returns the parsed response. Throws a
 *  categorized `ClipError` on any failure. */
export async function sendClip(
  endpoint: string,
  apiKey: string,
  workspaceId: string,
  body: ClipRequest,
): Promise<ClipResponse> {
  const base = endpoint.replace(/\/+$/, "");
  const url = workspaceId
    ? `${base}/api/v1/plugins/web-clipper/clip?workspace=${encodeURIComponent(workspaceId)}`
    : `${base}/api/v1/plugins/web-clipper/clip`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
  } catch (err) {
    // fetch() rejects on DNS failure, connection refused, CORS reject,
    // abort, etc. The user can usually fix these by checking the
    // endpoint URL and CORS settings.
    const msg =
      err instanceof Error
        ? `Could not reach server: ${err.message}`
        : "Could not reach server (network error).";
    throw new ClipError(msg, 0, "network");
  }

  const text = await response.text();
  let parsed: ClipResponse = {};
  let parseFailed = false;
  if (text) {
    try {
      parsed = JSON.parse(text) as ClipResponse;
    } catch {
      parseFailed = true;
    }
  }

  // Server returned success but no `path` field. The plugin's
  // handle_request exported an empty string or invalid response —
  // bug or a misbehaving plugin.
  if (response.ok && !parsed.path) {
    throw new ClipError(
      "Server returned 200 but no clip path in the response. " +
        "The web-clipper plugin may be misconfigured.",
      response.status,
      "server",
    );
  }

  if (parseFailed) {
    // Server returned non-JSON. If it was an error status, the body
    // is the error text — surface it.
    throw new ClipError(
      `Server returned ${response.status} with non-JSON body: ${text.slice(0, 200)}`,
      response.status,
      response.status >= 500 ? "server" : "config",
    );
  }

  if (!response.ok) {
    const kind: ClipErrorKind = response.status >= 500 ? "server" : "config";
    const serverMsg =
      parsed.error?.trim() || `Server returned ${response.status}`;
    throw new ClipError(serverMsg, response.status, kind, parsed.path);
  }

  return parsed;
}
