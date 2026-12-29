import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { ArrowLeft, Send, Trash2 } from "lucide-react";
import { supabase } from "../lib/supabase";

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

interface AiTutorProps {
  signedIn: boolean;
  userId?: string | null;
  onSignIn: () => void;
  onBack: () => void;
  branch: string;
}

const HISTORY_KEY_PREFIX = "mdc_ai_tutor_history_v1";
const CONVERSATION_KEY_PREFIX = "mdc_ai_tutor_conversation_v1";
const MAX_HISTORY = 20;

function historyKeyFor(userId?: string | null): string {
  const normalized = typeof userId === "string" ? userId.trim() : "";
  return normalized ? `${HISTORY_KEY_PREFIX}:${normalized}` : HISTORY_KEY_PREFIX;
}

function conversationKeyFor(userId?: string | null): string {
  const normalized = typeof userId === "string" ? userId.trim() : "";
  return normalized ? `${CONVERSATION_KEY_PREFIX}:${normalized}` : CONVERSATION_KEY_PREFIX;
}

function readHistory(storageKey: string): ChatMessage[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(storageKey) ?? "[]") as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is ChatMessage =>
      typeof item === "object" && item !== null
      && (item.role === "user" || item.role === "assistant")
      && typeof item.content === "string"
    ).slice(-MAX_HISTORY);
  } catch {
    return [];
  }
}

function readConversationId(storageKey: string): string {
  try {
    return window.localStorage.getItem(storageKey)?.trim() ?? "";
  } catch {
    return "";
  }
}

function renderText(text: string): ReactNode {
  const parts = text.split(/(\$\$[\s\S]*?\$\$|\$[^$\n]+\$)/g);
  return parts.map((part, index) => {
    const block = /^\$\$([\s\S]*?)\$\$$/.exec(part);
    if (block) return <div className="mdc-math-block" key={index}>{block[1].trim()}</div>;
    const inline = /^\$([^$\n]+)\$$/.exec(part);
    if (inline) return <span className="mdc-math-inline" key={index}>{inline[1]}</span>;
    return part.split("\n").map((line, lineIndex) => (
      <span key={`${index}-${lineIndex}`}>
        {lineIndex > 0 && <br />}
        {line}
      </span>
    ));
  });
}

export function AiTutor({ signedIn, userId, onSignIn, onBack, branch }: AiTutorProps) {
  const historyKey = historyKeyFor(userId);
  const conversationKey = conversationKeyFor(userId);
  const [messages, setMessages] = useState<ChatMessage[]>(() => readHistory(historyKey));
  const [conversationId, setConversationId] = useState<string>(() => readConversationId(conversationKey));
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const activeKeyRef = useRef(historyKey);

  useEffect(() => {
    if (activeKeyRef.current !== historyKey) {
      activeKeyRef.current = historyKey;
      setMessages(readHistory(historyKey));
      setConversationId(readConversationId(conversationKey));
      setError("");
    }
  }, [conversationKey, historyKey]);

  useEffect(() => {
    if (activeKeyRef.current !== historyKey) return;
    try {
      window.localStorage.setItem(historyKey, JSON.stringify(messages.slice(-MAX_HISTORY)));
    } catch {
      // Ignore storage quota / privacy-mode write errors without crashing the chat UI.
    }
  }, [historyKey, messages]);

  useEffect(() => {
    if (activeKeyRef.current !== historyKey) return;
    try {
      if (conversationId) {
        window.localStorage.setItem(conversationKey, conversationId);
      } else {
        window.localStorage.removeItem(conversationKey);
      }
    } catch {
      // Ignore storage write errors.
    }
  }, [conversationId, conversationKey, historyKey]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, loading]);

  const sendMessage = async (event: FormEvent) => {
    event.preventDefault();
    const message = input.trim();
    if (!message || loading) return;
    if (!signedIn || !supabase) {
      onSignIn();
      return;
    }

    setError("");
    setLoading(true);
    setInput("");
    const nextMessages: ChatMessage[] = [...messages, { role: "user", content: message }];
    setMessages(nextMessages);

    try {
      const { data: { session }, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !session?.access_token) throw new Error("Your session has expired. Sign in again.");

      const response = await fetch("/api/ai-chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`
        },
        body: JSON.stringify({
          message,
          ...(conversationId ? { conversationId } : {})
        })
      });
      const payload = await response.json().catch(() => ({})) as {
        text?: string;
        conversationId?: string;
        error?: string;
        code?: string;
      };
      if (!response.ok) {
        if (response.status === 404 && payload.code === "CONVERSATION_NOT_FOUND") {
          setConversationId("");
        }
        throw new Error(payload.error || "The AI tutor could not complete the request.");
      }
      if (!payload.text) throw new Error("The AI tutor returned an empty response.");
      if (typeof payload.conversationId === "string" && payload.conversationId.trim()) {
        setConversationId(payload.conversationId.trim());
      }
      setMessages((current) => [...current, { role: "assistant", content: payload.text ?? "" }]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The AI tutor could not complete the request.");
    } finally {
      setLoading(false);
    }
  };

  const clearConversation = () => {
    setMessages([]);
    setConversationId("");
    setError("");
    try {
      window.localStorage.removeItem(historyKey);
      window.localStorage.removeItem(conversationKey);
    } catch {
      // Ignore storage removal errors.
    }
  };

  return (
    <div className="mdc-ai-page">
      <div className="mdc-ai-heading">
        <button className="back-link" onClick={onBack} type="button"><ArrowLeft size={15} /> Dashboard</button>
        <button className="button button-outline" onClick={clearConversation} type="button" disabled={messages.length === 0}>
          <Trash2 size={15} /> Clear conversation
        </button>
      </div>
      <section className="mdc-ai-shell panel">
        <header className="mdc-ai-header">
          <img className="mdc-ai-header-logo" src="/branding/vimarsa-app-icon.svg" alt="MDC VIMARŚA" />
          <div>
            <span className="eyebrow">MDC GATE {new Date().getFullYear() + 1} · {branch}</span>
            <h1>MDC VIMARŚA</h1>
          </div>
        </header>

        {!signedIn ? (
          <div className="mdc-ai-auth">
            <h2>Sign in to use MDC VIMARŚA</h2>
            <p>Progress-based coaching is available only to the signed-in student account.</p>
            <button className="button button-primary" onClick={onSignIn} type="button">Sign in</button>
          </div>
        ) : (
          <>
            <div className="mdc-ai-messages" ref={scrollRef} aria-live="polite">
              {messages.length === 0 && (
                <div className="mdc-ai-empty">
                  <img className="mdc-ai-empty-logo" src="/branding/vimarsa-app-icon.svg" alt="" />
                  <h2>Namaste! I am VIMARŚA.</h2>
                  <p>Let's understand, explore and solve together.</p>
                  <div className="mdc-ai-suggestions">
                    {[
                      "Explain thevenin's theorem for GATE EE",
                      "Solve a 2-mark induction motor numerical step by step",
                      "Create 5 original Electrical Machines practice MSQs",
                      "Build a revision plan from my weak topics"
                    ].map((suggestion) => (
                      <button key={suggestion} type="button" onClick={() => setInput(suggestion)}>{suggestion}</button>
                    ))}
                  </div>
                </div>
              )}
              {messages.map((message, index) => (
                <article className={`mdc-ai-message ${message.role}`} key={`${message.role}-${index}`}>
                  {message.role === "assistant" && (
                    <img className="mdc-ai-message-avatar" src="/branding/vimarsa-app-icon.svg" alt="" />
                  )}
                  <strong>{message.role === "user" ? "You" : "MDC VIMARŚA"}</strong>
                  <div>{renderText(message.content)}</div>
                </article>
              ))}
              {loading && (
                <article className="mdc-ai-message assistant" aria-label="AI tutor is responding">
                  <img className="mdc-ai-message-avatar" src="/branding/vimarsa-app-icon.svg" alt="" />
                  <strong>MDC VIMARŚA</strong>
                  <div className="mdc-ai-loading"><span /><span /><span /></div>
                </article>
              )}
            </div>
            {error && <p className="mdc-ai-error" role="alert">{error}</p>}
            <form className="mdc-ai-form" onSubmit={sendMessage}>
              <label className="sr-only" htmlFor="mdc-ai-input">Message MDC VIMARŚA</label>
              <textarea
                id="mdc-ai-input"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }}
                maxLength={12_000}
                placeholder="Ask an EE or aptitude question..."
                rows={2}
              />
              <button className="button button-primary" type="submit" disabled={!input.trim() || loading}>
                <Send size={15} /> Send
              </button>
            </form>
          </>
        )}
      </section>
    </div>
  );
}
