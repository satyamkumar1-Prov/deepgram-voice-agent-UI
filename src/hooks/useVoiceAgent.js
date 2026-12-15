/**
 * useVoiceAgent.js
 * ─────────────────
 * Centralizes all official Deepgram React SDK hooks into one reusable hook.
 * All UI components consume this — no direct SDK imports in components.
 *
 * Verified against official @deepgram/react docs:
 *
 * useAgentState()  → { state, isIdle, isConnecting, isConnected,
 *                      isReconnecting, isDisconnected, isActive, start, stop }
 *
 * useAgentMode()   → { mode, isSpeaking, isListening }
 *                    mode values: "idle" | "listening" | "speaking"
 *                    ⚠️ "thinking" is NOT an official SDK mode.
 *
 * useAgentConversation() → { conversation, clearConversation, sendUserMessage }
 *                          conversation: ConversationEntry[]
 *                          each entry: { id, role, content }
 */

import { useEffect, useRef } from "react"
import {
  useAgentState,
  useAgentConversation,
  useAgentMode,
  useAgentSession,
  useAgentClientTool,
} from "@deepgram/react"
import { logEvent } from "../utils/eventLogger"

export function useVoiceAgent() {
  // ─── Raw session — used only for event logging ────────────────
  const session = useAgentSession()

  useEffect(() => {
    if (!session) return

    const onConnecting    = () => {
      console.log("[SDK] connecting")
      logEvent("connecting")
    }
    const onConnected     = () => {
      console.log("[SDK] connected")
      logEvent("connected")
    }
    const onWelcome       = (msg) => {
      console.log("[SDK] welcome", msg)
      logEvent("welcome", msg)
    }
    const onSettingsApplied = (msg) => {
      console.log("[SDK] settings-applied", msg)
      logEvent("settings-applied", msg)
    }
    const onDisconnected  = (reason) => {
      console.warn("[SDK] disconnected — reason:", reason)
      logEvent("disconnected", { reason }, "warning")
    }
    const onReconnecting  = (attempt, delayMs) => {
      console.warn(`[SDK] reconnecting attempt=${attempt} delay=${delayMs}ms`)
      logEvent("reconnecting", { attempt, delayMs }, "warning")
    }
    const onError         = (msg) => {
      console.error("[SDK] server error (raw):", msg)
      try {
        console.error("[SDK] server error (json):", JSON.stringify(msg, null, 2))
      } catch (e) {
        console.error("[SDK] server error (stringify failed):", e)
      }
      logEvent("error", msg, "error")
    }
    const onWarning       = (msg) => {
      console.warn("[SDK] server warning (raw):", msg)
      try {
        console.warn("[SDK] server warning (json):", JSON.stringify(msg, null, 2))
      } catch {}
      logEvent("warning", msg, "warning")
    }
    const onSdkError      = (err) => {
      console.error("[SDK] client error:", err)
      logEvent("sdk-error", { message: err?.message ?? String(err) }, "error")
    }
    const onLatencyReport = (msg) => {
      console.log("[SDK] latency-report", msg)
      logEvent("latency-report", { requestId: session.getId(), ...msg })
    }

    session.on("connecting",        onConnecting)
    session.on("connected",         onConnected)
    session.on("welcome",           onWelcome)
    session.on("settings-applied",  onSettingsApplied)
    session.on("disconnected",      onDisconnected)
    session.on("reconnecting",      onReconnecting)
    session.on("error",             onError)
    session.on("warning",           onWarning)
    session.on("sdk-error",         onSdkError)
    session.on("latency-report",    onLatencyReport)

    return () => {
      session.off("connecting",        onConnecting)
      session.off("connected",         onConnected)
      session.off("welcome",           onWelcome)
      session.off("settings-applied",  onSettingsApplied)
      session.off("disconnected",      onDisconnected)
      session.off("reconnecting",      onReconnecting)
      session.off("error",             onError)
      session.off("warning",           onWarning)
      session.off("sdk-error",         onSdkError)
      session.off("latency-report",    onLatencyReport)
    }
  }, [session])
  // ─── Connection state ──────────────────────────────────────────
  // state: "idle" | "connecting" | "connected" | "reconnecting" | "disconnected"
  const {
    state,
    isIdle,
    isConnecting,
    isConnected,
    isReconnecting,
    isDisconnected,
    isActive,
    start,
    stop,
  } = useAgentState()

  // ─── Agent mode ────────────────────────────────────────────────
  // mode: "idle" | "listening" | "speaking"
  // Transition from "speaking" → "listening" is playback-aware:
  // the SDK waits for the audio queue to fully drain before switching.
  const { mode, isSpeaking, isListening } = useAgentMode()

  // ─── end_call tool ─────────────────────────────────────────────
  // The prompt instructs the model to call "end_call" once the
  // conversation reaches a natural close. Deepgram only delivers the
  // request to us — we must call stop() ourselves to actually hang up.
  useAgentClientTool("end_call", async () => {
    console.log("[SDK] end_call requested by model")
    logEvent("end-call-requested")
    setTimeout(stop, 1500) // let the goodbye audio finish draining
    return JSON.stringify({ status: "ok" })
  })

  // ─── Conversation transcript ───────────────────────────────────
  // conversation: Array<{ id: string, role: "user"|"assistant", content: string }>
  const { conversation, clearConversation, sendUserMessage } = useAgentConversation()

  // Log each new transcript turn as it lands, so the STT→LLM→TTS
  // pipeline output is captured the same way connection events are.
  const loggedTurnCount = useRef(0)
  useEffect(() => {
    for (let i = loggedTurnCount.current; i < conversation.length; i++) {
      const entry = conversation[i]
      console.log("[SDK] conversation-entry", entry)
      logEvent("conversation-entry", entry)
    }
    loggedTurnCount.current = conversation.length
  }, [conversation])

  // ─── Derived helpers ───────────────────────────────────────────
  // "thinking" is not an SDK mode. We approximate it as the window
  // between the user finishing speech and the agent starting to speak.
  // In practice: connected + not listening + not speaking = processing.
  const isThinking = isConnected && !isListening && !isSpeaking

  // Log listening/thinking/speaking transitions — the visible boundary
  // between STT (listening), LLM think time (thinking), and TTS
  // playback (speaking) in the pipeline.
  const lastLoggedStage = useRef(null)
  useEffect(() => {
    if (!isConnected) return
    const currentStage = isListening ? "listening" : isSpeaking ? "speaking" : "thinking"
    if (currentStage !== lastLoggedStage.current) {
      console.log("[SDK] pipeline-stage", currentStage)
      logEvent("pipeline-stage", { stage: currentStage })
      lastLoggedStage.current = currentStage
    }
  }, [isConnected, isListening, isSpeaking, isThinking])

  return {
    // ── Connection ────────────────────────────────────────────────
    state,           // raw SDK state string
    isIdle,
    isConnecting,
    isConnected,
    isReconnecting,
    isDisconnected,
    isActive,

    // ── Mode ──────────────────────────────────────────────────────
    mode,            // raw SDK mode string: "idle" | "listening" | "speaking"
    isListening,
    isSpeaking,
    isThinking,      // derived — not an official SDK mode

    // ── Conversation ──────────────────────────────────────────────
    conversation,
    clearConversation,
    sendUserMessage,

    // ── Actions ───────────────────────────────────────────────────
    // Aliased as connect/disconnect for compatibility with existing UI components
    connect:    start,
    disconnect: stop,
  }
}