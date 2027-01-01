import { Component, memo, useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import type { Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { ArrowLeft, Send, Trash2 } from "lucide-react";
import { supabase } from "../lib/supabase";
import { TARGET_EXAM_YEAR } from "../lib/exam";
import { YuktiAgentMark } from "./YuktiAgentMark";
import "katex/dist/katex.min.css";
import "./AiTutor.css";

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
const REQUEST_TIMEOUT_MS = 90_000;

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

interface Segment {
  code: boolean;
  text: string;
}

const FENCE = /^(?:[ \t]*>)*[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)?(`{3,}|~{3,})(.*)/;
const LIST_ITEM = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]/;
const CODE_SPAN = /(?<![\\`])(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\1(?!`)/g;
const NATIVE_MATH = /(?<!\\)(?:\$\$[\s\S]*?\$\$|\$(?!\$)(?:\\.|[^$\n])*?\$(?!\$))/g;
const LEGACY_MATH = /(?<!\\)(?:\\\[((?:(?!\n[ \t>]*\n)[\s\S])*?)\\\]|\\\(((?:(?!\n[ \t>]*\n)[\s\S])*?)\\\))/g;

// Separates fenced (closed or not) and indented code blocks from ordinary text.
function splitCodeBlocks(text: string): Segment[] {
  const segments: Segment[] = [];
  let fence = "";
  let indentedCode = false;
  let afterBlank = true;
  let inList = false;

  for (const line of text.split(/(?<=\n)/)) {
    const match = FENCE.exec(line.replace(/\r?\n$/, ""));
    const indented = /^(?: {4}|\t)/.test(line);
    const blank = line.trim() === "";
    let code = false;

    if (fence) {
      code = true;
      const bare = line.replace(/^[ \t>]*/, "").trim();
      if (bare.startsWith(fence) && bare === bare[0].repeat(bare.length)) fence = "";
    } else if (match && !(match[1].startsWith("`") && match[2].includes("`"))) {
      code = true;
      fence = match[1];
    } else if (indented && !inList && (afterBlank || indentedCode)) {
      code = true;
    }

    indentedCode = code && indented;
    afterBlank = blank;
    if (!blank && !indented) inList = LIST_ITEM.test(line) || (inList && line.startsWith("  "));

    const last = segments[segments.length - 1];
    if (last && last.code === code) last.text += line;
    else segments.push({ code, text: line });
  }
  return segments;
}

// Keeps native dollar math unchanged and adapts only legacy \(...\)/\[...\] delimiters.
function normalizeProse(prose: string): string {
  const codeSpans: string[] = [];
  const mathSpans: string[] = [];
  const codeMasked = prose.replace(CODE_SPAN, (span) => `\u0000C${codeSpans.push(span) - 1}\u0000`);
  const mathMasked = codeMasked.replace(NATIVE_MATH, (span) => `\u0000M${mathSpans.push(span) - 1}\u0000`);

  const rewrittenLegacyMath = mathMasked.replace(LEGACY_MATH, (match, bracket: string | undefined, paren: string | undefined, offset: number, source: string) => {
    if (paren !== undefined) return `$${paren.trim().replace(/\s*\n[ \t>]*/g, " ")}$`;

    const body = (bracket ?? "").trim();
    const before = source.slice(source.lastIndexOf("\n", offset - 1) + 1, offset);
    const end = source.indexOf("\n", offset + match.length);
    const after = source.slice(offset + match.length, end === -1 ? source.length : end);
    const [prefix, quote, marker = ""] = /^([ \t>]*)((?:[-*+]|\d+[.)])[ \t]+)?/.exec(before) ?? ["", "", ""];
    const indent = quote + " ".repeat(marker.length);
    const leading = quote.includes(">") ? /^[ \t>]*/ : /^[ \t]*/;
    const lines = body.split("\n").map((line) => indent + line.replace(leading, "")).join("\n");
    const head = before === prefix ? "" : `\n${indent}`;
    const tail = after.trim() ? `\n${indent}` : "";
    return `${head}$$\n${lines}\n${indent}$$${tail}`;
  });

  const protectedMath = rewrittenLegacyMath.replace(NATIVE_MATH, (span) => `\u0000M${mathSpans.push(span) - 1}\u0000`);
  const tableSafeMath = protectedMath.replace(/^[ \t>]*\|.*$/gm, (row) =>
    row.replace(/\u0000M(\d+)\u0000/g, (token, index: string) => {
      const spanIndex = Number(index);
      const math = mathSpans[spanIndex] ?? "";
      if (!math.startsWith("$") || math.startsWith("$$")) return token;
      mathSpans[spanIndex] = math.replace(/(?<!\\)\|/g, "\\vert ");
      return token;
    })
  );
  const normalizedLists = tableSafeMath.replace(
    /^([ \t>]*)(\d+)([.)])([ \t]+)\2[ \t]*[.)][ \t]+/gm,
    (_match, prefix: string, number: string, marker: string, spacing: string) => `${prefix}${number}${marker}${spacing}`
  );
  const repairedEmphasis = repairMalformedEmphasis(normalizedLists);
  const withMath = repairedEmphasis.replace(/\u0000M(\d+)\u0000/g, (_match, index: string) => mathSpans[Number(index)] ?? "");
  return withMath.replace(/\u0000C(\d+)\u0000/g, (_match, index: string) => codeSpans[Number(index)] ?? "");
}

function repairMalformedEmphasis(text: string): string {
  return text.split(/(\n[ \t]*\n)/).map((paragraph) => {
    if (!paragraph.trim()) return paragraph;

    const listMarkers: string[] = [];
    const masked = paragraph.replace(/^([ \t>]*)(\*)(([ \t]+))/gm, (_match, prefix: string, marker: string, spacing: string) =>
      `${prefix}\u0000L${listMarkers.push(marker) - 1}\u0000${spacing}`
    );
    const singleAsterisk = /(?<!\\)(?<!\*)\*(?!\*)/g;
    const unmatchedCandidates = [...masked.matchAll(singleAsterisk)].filter((match) => {
      const index = match.index ?? 0;
      const previous = masked[index - 1] ?? "";
      const next = masked[index + 1] ?? "";
      return !(/\w/.test(previous) && /\w/.test(next))
        && !(previous && next && /\s/.test(previous) && /\s/.test(next));
    });

    const repaired = unmatchedCandidates.length % 2 === 1
      ? masked.replace(singleAsterisk, (marker, index: number, source: string) =>
          /\w/.test(source[index - 1] ?? "") && /\w/.test(source[index + 1] ?? "")
            || (/\s/.test(source[index - 1] ?? "") && /\s/.test(source[index + 1] ?? ""))
            ? marker
            : ""
        )
      : masked;

    return repaired.replace(/\u0000L(\d+)\u0000/g, (_match, index: string) => listMarkers[Number(index)] ?? "*");
  }).join("");
}

function normalizeMath(text: string): string {
  return splitCodeBlocks(text).map((segment) => segment.code ? segment.text : normalizeProse(segment.text)).join("");
}

interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

const FINAL_HEADING = /^\s*(?:\d+[.)]\s*)?(?:final answer|conclusion)\b/i;
const FINAL_LINE = /^\s*(?:final answer(?: with units)?|conclusion)\s*(?::|$)/i;
const TRAPS_HEADING = /^\s*(?:\d+[.)]\s*)?common (?:gate )?traps?\b/i;

const textOf = (node: HastNode): string => node.value ?? node.children?.map(textOf).join("") ?? "";
const headingLevel = (node: HastNode): number => Number(/^h([1-6])$/.exec(node.tagName ?? "")?.[1] ?? 0);

// Boxes a whole "Final Answer" or "Conclusion" section, up to the next heading of the same or higher level.
function rehypeFinalAnswer() {
  return (tree: HastNode) => {
    const nodes = tree.children ?? [];
    const output: HastNode[] = [];
    for (let index = 0; index < nodes.length; index += 1) {
      const node = nodes[index];
      const level = headingLevel(node);
      const isHeading = level > 0 && FINAL_HEADING.test(textOf(node));
      const isLine = node.tagName === "p" && FINAL_LINE.test(textOf(node));
      const isTrapsHeading = level > 0 && TRAPS_HEADING.test(textOf(node));
      const isTrapsLine = node.tagName === "p" && TRAPS_HEADING.test(textOf(node).trim());

      if (node.tagName === "ul" || node.tagName === "ol") {
        for (const item of node.children ?? []) {
          if (item.tagName === "li" && FINAL_LINE.test(textOf(item).trim())) {
            item.properties = { ...item.properties, className: ["yukti-final"] };
          }
        }
      }
      if (isTrapsHeading || isTrapsLine) {
        const group = [node];
        while (index + 1 < nodes.length) {
          const next = nodes[index + 1];
          const nextLevel = headingLevel(next);
          if ((nextLevel > 0 && (!isTrapsHeading || nextLevel <= level)) || next.tagName === "hr" || next.tagName === "section") break;
          group.push(next);
          index += 1;
        }
        output.push({ type: "element", tagName: "section", properties: { className: ["yukti-traps"] }, children: group });
        continue;
      }
      if (!isHeading && !isLine) {
        output.push(node);
        continue;
      }

      const group = [node];
      // "Final Answer: 5 A" is complete in itself; a bare label owns what follows.
      if (isHeading || /(?:answer|units|conclusion)\s*:?\s*$/i.test(textOf(node))) {
        while (index + 1 < nodes.length) {
          const next = nodes[index + 1];
          const nextLevel = headingLevel(next);
          if ((nextLevel > 0 && (!isHeading || nextLevel <= level)) || next.tagName === "hr" || next.tagName === "section") break;
          group.push(next);
          index += 1;
        }
      }
      output.push({ type: "element", tagName: "section", properties: { className: ["yukti-final"] }, children: group });
    }
    tree.children = output;
  };
}

// Raw HTML in a reply is not rendered; react-markdown ignores it by default.

const markdownComponents: Components = {
  h1: ({ children, ...props }) => (
    <h2 {...props}>{children}</h2>
  ),

  a: ({ children, ...props }) => (
    <a {...props} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ),

  span: ({ children, className, ...props }) => {
    const classes = className?.split(/\s+/) ?? [];
    if (classes.includes("katex")) {
      return (
        <span className="yukti-math-scroll">
          <span {...props} className={className}>{children}</span>
        </span>
      );
    }
    return <span {...props} className={className}>{children}</span>;
  },

  table: (props) => (
    <div
      className="yukti-table"
      role="region"
      aria-label="Table"
      tabIndex={0}
    >
      <table {...props} />
    </div>
  )
};


const AssistantAnswer = memo(function AssistantAnswer({ content }: { content: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkMath, remarkBreaks]}
      rehypePlugins={[rehypeFinalAnswer, [rehypeKatex, { throwOnError: false, errorColor: "currentColor" }]]}
      components={markdownComponents}
      disallowedElements={["img"]}
    >
      {normalizeMath(content)}
    </ReactMarkdown>
  );
});

// If rendering ever throws, show that one reply as plain text and keep the chat usable.
class AnswerBoundary extends Component<{ content: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? <div className="yukti-question">{this.props.content}</div> : this.props.children;
  }
}

// A separate instance per account: no message, draft or pending reply can cross over.
export function AiTutor(props: AiTutorProps) {
  return <TutorSession key={historyKeyFor(props.userId)} {...props} />;
}

function TutorSession({ signedIn, userId, onSignIn, onBack, branch }: AiTutorProps) {
  const historyKey = historyKeyFor(userId);
  const conversationKey = conversationKeyFor(userId);
  const [messages, setMessages] = useState<ChatMessage[]>(() => readHistory(historyKey));
  const [conversationId, setConversationId] = useState<string>(() => readConversationId(conversationKey));
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  // The one pending request. Also blocks a second send before React re-renders.
  const controllerRef = useRef<AbortController | null>(null);

  // Cancel on unmount, which includes switching accounts.
  useEffect(() => () => controllerRef.current?.abort(), []);

  useEffect(() => {
    try {
      window.localStorage.setItem(historyKey, JSON.stringify(messages.slice(-MAX_HISTORY)));
    } catch {
      // Ignore storage quota / privacy-mode write errors without crashing the chat UI.
    }
  }, [historyKey, messages]);

  useEffect(() => {
    try {
      if (conversationId) {
        window.localStorage.setItem(conversationKey, conversationId);
      } else {
        window.localStorage.removeItem(conversationKey);
      }
    } catch {
      // Ignore storage write errors.
    }
  }, [conversationId, conversationKey]);

  // Follow new messages; show a new reply from its first line.
  useEffect(() => {
    const box = scrollRef.current;
    if (!box) return;
    const reply = !loading && messages[messages.length - 1]?.role === "assistant"
      ? box.querySelector<HTMLElement>(".mdc-ai-message:last-of-type")
      : null;
    const top = reply
      ? box.scrollTop + reply.getBoundingClientRect().top - box.getBoundingClientRect().top
      : box.scrollHeight;
    box.scrollTo({ top, behavior: "smooth" });
  }, [messages, loading]);

  const sendMessage = async (event: FormEvent) => {
    event.preventDefault();
    const message = input.trim();
    if (!message || controllerRef.current) return;
    if (!signedIn || !supabase) {
      onSignIn();
      return;
    }

    const controller = new AbortController();
    controllerRef.current = controller;
    let timedOut = false;
    const timer = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, REQUEST_TIMEOUT_MS);

    setError("");
    setLoading(true);
    setInput("");
    const nextMessages: ChatMessage[] = [...messages, { role: "user", content: message }];
    setMessages(nextMessages);

    try {
      const { data: { session }, error: sessionError } = await supabase.auth.getSession();
      if (controller.signal.aborted && !timedOut) return;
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
        }),
        signal: controller.signal
      });
      const payload = (await response.json().catch(() => null) ?? {}) as {
        text?: unknown;
        conversationId?: unknown;
        error?: string;
        code?: string;
      };
      controller.signal.throwIfAborted();
      if (!response.ok) {
        if (response.status === 404 && payload.code === "CONVERSATION_NOT_FOUND") {
          setConversationId("");
        }
        throw new Error(payload.error || (response.status === 401
          ? "Your session has expired. Sign in again."
          : "MDC YUKTI could not complete the request."));
      }
      const text = typeof payload.text === "string" ? payload.text : "";
      if (!text.trim()) throw new Error("MDC YUKTI returned an empty response.");

      // Drop the reply if the signed-in account changed while it was on its way.
      const { data: { session: current } } = await supabase.auth.getSession();
      if (controller.signal.aborted && !timedOut) return;
      if (current?.user.id !== session.user.id) throw new Error("Your sign-in changed. Sign in again.");

      if (typeof payload.conversationId === "string" && payload.conversationId.trim()) {
        setConversationId(payload.conversationId.trim());
      }
      setMessages((previous) => [...previous, { role: "assistant", content: text }]);
    } catch (caught) {
      if (timedOut) setError("MDC YUKTI took too long to reply. Please try again.");
      else if (!controller.signal.aborted) {
        setError(caught instanceof Error ? caught.message : "MDC YUKTI could not complete the request.");
      }
    } finally {
      window.clearTimeout(timer);
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        setLoading(false);
      }
    }
  };

  const clearConversation = () => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setLoading(false);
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
          <YuktiAgentMark className="mdc-ai-header-logo" />
          <div>
            <span className="eyebrow">MDC GATE {TARGET_EXAM_YEAR} · {branch}</span>
            <h1>MDC YUKTI</h1>
            <span className="eyebrow">युक्ति · Think Deeper. Solve Smarter.</span>
          </div>
        </header>

        {!signedIn ? (
          <div className="mdc-ai-auth">
            <h2>Sign in to use MDC YUKTI</h2>
            <p>Progress-based coaching is available only to the signed-in student account.</p>
            <button className="button button-primary" onClick={onSignIn} type="button">Sign in</button>
          </div>
        ) : (
          <>
            <div className="mdc-ai-messages" ref={scrollRef} aria-live="polite">
              {messages.length === 0 && (
                <div className="mdc-ai-empty">
                  <span className="mdc-ai-empty-logo" aria-hidden="true" />
                  <h2>Namaste! I am YUKTI.</h2>
                  <p>Let’s understand, explore and solve together.</p>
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
                    <span className="mdc-ai-message-avatar" aria-hidden="true" />
                  )}
                  <strong>{message.role === "user" ? "You" : "MDC YUKTI"}</strong>
                  {message.role === "user" ? (
                    <div className="yukti-question">{message.content}</div>
                  ) : (
                    <div className="yukti-answer yukti-message-content">
                      {message.content.trim() ? (
                        <AnswerBoundary key={message.content} content={message.content}>
                          <AssistantAnswer content={message.content} />
                        </AnswerBoundary>
                      ) : <p>This reply is empty. Please ask again.</p>}
                    </div>
                  )}
                </article>
              ))}
              {loading && (
                <article className="mdc-ai-message assistant" aria-label="MDC YUKTI is responding">
                  <span className="mdc-ai-message-avatar" aria-hidden="true" />
                  <strong>MDC YUKTI</strong>
                  <div className="mdc-ai-loading"><span /><span /><span /></div>
                </article>
              )}
            </div>
            {error && <p className="mdc-ai-error" role="alert">{error}</p>}
            <form className="mdc-ai-form" onSubmit={sendMessage}>
              <label className="sr-only" htmlFor="mdc-ai-input">Message MDC YUKTI</label>
              <textarea
                id="mdc-ai-input"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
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
