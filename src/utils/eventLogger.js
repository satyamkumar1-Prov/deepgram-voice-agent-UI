/**
 * eventLogger.js
 * ──────────────
 * Fire-and-forget POST to the Python logging service (server/app.py),
 * so SDK events are persisted to a file/stdout, not just the browser console.
 */
export function logEvent(event, payload, level = "info") {
  fetch("/api/logs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      event,
      level,
      payload,
      timestamp: new Date().toISOString(),
    }),
  }).catch((err) => {
    console.warn("[eventLogger] failed to persist log:", err)
  })
}
