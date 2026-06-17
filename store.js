/**
 * In-memory conversation + dedup + rate-limit state, keyed by customer phone.
 *
 * The functions are async on purpose: in production this module was backed by a
 * remote KV store (Upstash Redis), so the rest of the app awaits it. Swapping
 * this file for a Redis-backed implementation requires no changes elsewhere.
 */

const MAX_MESSAGES = 12; // bound token usage per conversation
const HISTORY_TTL = 60 * 60 * 24 * 3; // 3 days

// --- tiny in-memory KV with TTL ---
const kv = new Map(); // key -> { value, expiresAt }

function get(key) {
  const hit = kv.get(key);
  if (!hit) return undefined;
  if (hit.expiresAt && hit.expiresAt < Date.now()) {
    kv.delete(key);
    return undefined;
  }
  return hit.value;
}
function set(key, value, ttlSec) {
  kv.set(key, { value, expiresAt: ttlSec ? Date.now() + ttlSec * 1000 : 0 });
}

const histKey = (phone) => `hist:${phone}`;

export async function getHistory(phone) {
  return get(histKey(phone)) || [];
}

/**
 * Replaces the full history for a phone. The LLM service returns the complete
 * updated message array (including tool_use / tool_result pairs), so we store
 * it wholesale rather than appending piecemeal — this avoids splitting a
 * tool_use block from its matching tool_result, which the API rejects.
 */
export async function setHistory(phone, messages) {
  let trimmed = messages;
  if (messages.length > MAX_MESSAGES) {
    trimmed = messages.slice(messages.length - MAX_MESSAGES);
    // History must not start with an assistant tool_use or a tool_result user
    // turn. Drop leading messages until we reach a clean user text turn.
    while (trimmed.length && !isCleanStart(trimmed[0])) trimmed.shift();
  }
  set(histKey(phone), trimmed, HISTORY_TTL);
}

function isCleanStart(msg) {
  // tool_result turns have array content; a fresh customer text turn is a string.
  return msg.role === "user" && typeof msg.content === "string";
}

/**
 * Webhook de-duplication: Meta can deliver the same message id more than once.
 * Returns true the FIRST time an id is seen, false on repeats.
 */
export async function isFirstDelivery(messageId, windowSec = 60 * 60 * 6) {
  if (!messageId) return true;
  const key = `msg:${messageId}`;
  if (get(key)) return false;
  set(key, 1, windowSec);
  return true;
}

/**
 * Simple per-phone rate limit: allow up to `max` messages per `windowSec`.
 * Returns true if allowed, false if the sender is over the limit.
 */
export async function allowMessage(phone, max = 20, windowSec = 60) {
  const key = `rl:${phone}:${Math.floor(Date.now() / 1000 / windowSec)}`;
  const count = get(key) || 0;
  if (count >= max) return false;
  set(key, count + 1, windowSec);
  return true;
}
