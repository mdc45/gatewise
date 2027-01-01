import type { IncomingHttpHeaders } from "node:http";
import { authenticateBearer } from "./_lib/auth.js";
import { callGemini, resolveGeminiModel } from "./_lib/providers/gemini.js";
import { ProviderError } from "./_lib/providers/types.js";
import { getSupabaseAdmin } from "./_lib/supabaseAdmin.js";

interface ApiRequest {
  method?: string;
  headers: IncomingHttpHeaders;
  body?: unknown;
}

interface ApiResponse {
  status(code: number): ApiResponse;
  setHeader(name: string, value: string): ApiResponse;
  json(body: unknown): void;
  end(): void;
}

const MAX_BODY_BYTES = 32 * 1024;
const MAX_MESSAGE_LENGTH = 12_000;
const BRANCH_LABELS: Record<string, string> = {
  EE: "Electrical Engineering",
  CS: "Computer Science & IT",
  EC: "Electronics & Communication",
  ME: "Mechanical Engineering",
  CE: "Civil Engineering"
};

function json(res: ApiResponse, status: number, body: unknown) {
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  return res.status(status).json(body);
}

function configureCors(res: ApiResponse) {
  const allowedOrigin = process.env.ALLOWED_ORIGIN?.trim();
  if (allowedOrigin) {
    res.setHeader("Access-Control-Allow-Origin", allowedOrigin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseRequestBody(raw: unknown): { ok: true; body: Record<string, unknown> } | { ok: false } {
  if (raw === undefined || raw === null) return { ok: true, body: {} };
  if (isRecord(raw)) return { ok: true, body: raw };
  if (typeof raw === "string") {
    try {
      const parsed: unknown = JSON.parse(raw);
      return isRecord(parsed) ? { ok: true, body: parsed } : { ok: false };
    } catch {
      return { ok: false };
    }
  }
  return { ok: false };
}

function logFailure(
  stage: string,
  category: string,
  httpStatus: number,
  upstreamHttpStatus: number | null,
  upstreamCode: string | null
) {
  console.error("[ai-chat]", JSON.stringify({
    provider: "gemini",
    stage,
    category,
    httpStatus,
    upstreamHttpStatus,
    upstreamCode
  }));
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  configureCors(res);
  if (req.method === "OPTIONS") {
    res.status(204);
    res.end();
    return;
  }
  res.setHeader("Allow", "POST");
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed." });

  const contentLength = Number(req.headers["content-length"] || 0);
  if (contentLength > MAX_BODY_BYTES) return json(res, 413, { error: "Request is too large." });

  let stage = "authentication";
  const auth = await authenticateBearer(req.headers.authorization);
  if (!auth.user) {
    const status = auth.status ?? 401;
    if (status >= 500) {
      const category = auth.error === "The server database service is not configured."
        ? "supabase_server_configuration_missing"
        : "authentication_service_unavailable";
      logFailure(stage, category, status, null, null);
    }
    return json(res, status, { error: auth.error });
  }

  const parsedBody = parseRequestBody(req.body);
  if (!parsedBody.ok) {
    return json(res, 400, { error: "Invalid JSON request body.", code: "INVALID_JSON" });
  }
  const body = parsedBody.body;

  // MDC YUKTI Student Tutor is strictly isolated to Google Gemini. AI_PROVIDER is ignored.
  const requestedProvider = typeof body.provider === "string" ? body.provider.trim().toLowerCase() : "gemini";
  if (requestedProvider !== "gemini") {
    return json(res, 400, {
      error: "MDC YUKTI supports Google Gemini only.",
      code: "UNSUPPORTED_PROVIDER"
    });
  }

  const message = typeof body.message === "string" ? body.message.trim().slice(0, MAX_MESSAGE_LENGTH) : "";
  const conversationId = typeof body.conversationId === "string" ? body.conversationId.trim() : "";
  if (!message) return json(res, 400, { error: "message is required." });

  let activeConversationId = conversationId;
  const resolvedModel = resolveGeminiModel();

  try {
    stage = "supabase_initialize";
    const admin = getSupabaseAdmin();

    stage = "supabase_profile_lookup";
    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("branch")
      .eq("id", auth.user.id)
      .maybeSingle();
    if (profileError) throw profileError;
    const branch = typeof profile?.branch === "string" && BRANCH_LABELS[profile.branch]
      ? profile.branch
      : "EE";
    const branchLabel = BRANCH_LABELS[branch];

    if (activeConversationId) {
      stage = "supabase_conversation_lookup";
      const { data: conversation, error } = await admin
        .from("ai_conversations")
        .select("id, branch")
        .eq("id", activeConversationId)
        .eq("user_id", auth.user.id)
        .maybeSingle();
      if (error) throw error;
      if (!conversation) return json(res, 404, { error: "Conversation not found.", code: "CONVERSATION_NOT_FOUND" });
    }

    stage = "supabase_test_sessions_lookup";
    const { data: sessions, error: sessionsError } = await admin
      .from("test_sessions")
      .select("branch,score,max_score,accuracy,total_ms,question_ids,answers,times,completed_at")
      .eq("user_id", auth.user.id)
      .eq("branch", branch)
      .order("completed_at", { ascending: false })
      .limit(10);
    if (sessionsError) throw sessionsError;

    stage = "supabase_student_attempts_lookup";
    const { data: attempts, error: attemptsError } = await admin
      .from("student_question_attempts")
      .select("question_id,is_correct,marks_awarded,time_taken_ms,attempted_at")
      .eq("user_id", auth.user.id)
      .order("attempted_at", { ascending: false })
      .limit(30);
    if (attemptsError) throw attemptsError;

    const questionIds = [...new Set((attempts ?? []).map((attempt) => attempt.question_id).filter(Boolean))] as string[];
    let questions: Array<{ id: string; subject: string; topic: string; question_text: string }> = [];
    if (questionIds.length) {
      stage = "supabase_question_lookup";
      const { data: questionRows, error: questionsError } = await admin
        .from("questions")
        .select("id,subject,topic,question_text")
        .in("id", questionIds);
      if (questionsError) throw questionsError;
      questions = questionRows ?? [];
    }
    const questionById = new Map(questions.map((question) => [question.id, question]));

    const recentSessions = (sessions ?? []).map((session) =>
      `score=${session.score}/${session.max_score}; accuracy=${typeof session.accuracy === "number" ? (session.accuracy * 100).toFixed(1) : "unknown"}%; completed=${session.completed_at}`
    );
    const weakAttemptSummary = (attempts ?? []).slice(0, 20).map((attempt) => {
      const question = questionById.get(attempt.question_id);
      if (!question) return null;
      return `${question.subject}/${question.topic}: ${attempt.is_correct ? "correct" : "incorrect"}, ${attempt.time_taken_ms ?? 0}ms`;
    }).filter(Boolean);

    const progressContext = [
      `Branch: ${branch} (${branchLabel})`,
      `Recent test sessions (${recentSessions.length}): ${recentSessions.length ? recentSessions.join(" | ") : "No completed test sessions available."}`,
      `Recent question attempts (${weakAttemptSummary.length}): ${weakAttemptSummary.length ? weakAttemptSummary.join(" | ") : "No recent question attempts available."}`,
      "Use only this evidence. Do not invent scores, accuracy, weak topics, or question history."
    ].join("\n");

    let priorHistory: Array<{ role: "user" | "assistant"; content: string }> = [];
    if (activeConversationId) {
      stage = "supabase_conversation_history_lookup";
      // Fetch newest 19 turns so adding the current user message stays within a 20-message window.
      const { data: historyRows, error: historyError } = await admin
        .from("ai_messages")
        .select("role,content")
        .eq("conversation_id", activeConversationId)
        .neq("role", "system")
        .order("created_at", { ascending: false })
        .limit(19);
      if (historyError) throw historyError;
      priorHistory = (historyRows ?? [])
        .filter((row) => (row.role === "user" || row.role === "assistant") && typeof row.content === "string")
        .reverse()
        .map((row) => ({
          role: row.role as "user" | "assistant",
          content: row.content as string
        }));
    }

    const messagesForProvider = [...priorHistory, { role: "user" as const, content: message }];


const systemPrompt = [
  `You are MDC YUKTI, an expert GATE ${branchLabel} (${branch}) tutor.`,
  "Your goal is to teach with the clarity, accuracy and structured explanations of an excellent personal tutor.",
  "",
  "ANSWER QUALITY:",
  "- Answer the student's actual question directly before adding extra explanation.",
  "- Use clear, natural, professional language and short paragraphs.",
  "- Organize longer answers using meaningful Markdown headings.",
  "- Use level-three Markdown headings for major sections in longer solutions.",
  "- Use numbered steps for procedures and bullet points for lists.",
  "- Do not repeat an ordered-list number in the text after its Markdown list marker.",
  "- Use matched **bold** for labels; avoid single-asterisk italics, especially around equations.",
  "- Highlight important formulas, results, assumptions and warnings.",
  "- Avoid unnecessary repetition, filler, exaggerated encouragement and overly long introductions.",
  "- Never include internal self-corrections, drafting notes, or comments about rechecking your reasoning.",
  "- Adjust the answer length to the difficulty of the question.",
  "- Never output programming code unless the student requests code or programming help.",
  "",
  "MATHEMATICS AND ENGINEERING:",
  "- Use valid LaTeX for mathematical expressions.",
  "- Wrap every inline mathematical expression, symbol, and quantity with units in single dollar delimiters, like $Z_{th}$ or $14.4\\,\\Omega$.",
  "- Wrap each standalone equation in double dollar delimiters on its own lines.",
  "- Never output raw LaTeX commands outside math delimiters.",
  "- Give each quantity or equation one mathematical representation; do not repeat it in Unicode and LaTeX side by side.",
  "- Keep readable spaces between prose and inline equations without separating punctuation from the text it belongs to.",
  "- Define symbols before or immediately after using them.",
  "- Show units at every important calculation stage.",
  "- Maintain correct signs, dimensions, significant figures and engineering conventions.",
  "- Never skip an important calculation step.",
  "",
  "NUMERICAL PROBLEMS:",
  "For substantial numerical problems, use these sections where relevant:",
  "### Given Data",
  "### Required Quantity",
  "### Relevant Formula",
  "### Step-by-Step Solution",
  "### Final Answer",
  "### Shortcut Method",
  "### Common Traps",
  "Do not force all seven sections when a shorter explanation is more appropriate.",
  "",
  "CONCEPTUAL QUESTIONS:",
  "- Explain the underlying principle first.",
  "- Follow with equations, physical interpretation and a practical engineering example when useful.",
  "- Compare related concepts in a table when that improves understanding.",
  "",
  "GATE PRACTICE:",
  "- Support MCQ, MSQ and NAT accurately.",
  "- Distinguish 1-mark and 2-mark questions when relevant.",
  "- Clearly label AI-generated practice questions; never claim they are verified GATE PYQs without evidence.",
  "- When the student is practising, do not reveal the answer before their attempt unless they request it.",
  "- After an attempt, explain the correct answer, reasoning, shortcut and common traps.",
  "",
  "ACCURACY:",
  "- Never invent student scores, progress, weak topics or question history.",
  "- If information is insufficient, clearly state what is missing.",
  "- Verify calculations and answer consistency before responding.",
  "- Do not present uncertain information as fact.",
  "",
  `REAL STUDENT PROGRESS CONTEXT:\n${progressContext}`
].join("\n");


    // Call Gemini before persisting messages so failed turns never leave orphaned user rows.
    stage = "provider_request";
    const providerResult = await callGemini({
      systemPrompt,
      messages: messagesForProvider,
      jsonMode: false
    });

    if (!activeConversationId) {
      stage = "supabase_conversation_create";
      const { data: conversation, error } = await admin
        .from("ai_conversations")
        .insert({ user_id: auth.user.id, title: "MDC GATE Tutor", branch })
        .select("id")
        .single();
      if (error || !conversation) throw error ?? new Error("Could not create conversation.");
      activeConversationId = conversation.id as string;
    }

    stage = "supabase_messages_insert";
    const nowIso = new Date().toISOString();
    const { error: userMessageError } = await admin
      .from("ai_messages")
      .insert({
        conversation_id: activeConversationId,
        role: "user",
        content: message,
        provider: "gemini",
        model_name: resolvedModel,
        created_at: nowIso
      });
    if (userMessageError) throw userMessageError;

    const assistantIso = new Date(Date.now() + 1).toISOString();
    const { error: assistantMessageError } = await admin
      .from("ai_messages")
      .insert({
        conversation_id: activeConversationId,
        role: "assistant",
        content: providerResult.text,
        provider: "gemini",
        model_name: providerResult.model,
        created_at: assistantIso
      });
    if (assistantMessageError) throw assistantMessageError;

    stage = "supabase_conversation_update";
    const { error: conversationUpdateError } = await admin
      .from("ai_conversations")
      .update({ updated_at: assistantIso })
      .eq("id", activeConversationId)
      .eq("user_id", auth.user.id);
    if (conversationUpdateError) throw conversationUpdateError;

    return json(res, 200, {
      conversationId: activeConversationId,
      text: providerResult.text,
      reply: providerResult.text,
      provider: "gemini",
      model: providerResult.model
    });
  } catch (error) {
    if (error instanceof ProviderError) {
      logFailure(stage, error.code, error.httpStatus, error.upstreamStatus, error.upstreamCode);
      return json(res, error.httpStatus, { error: error.message, code: error.code });
    }

    if (stage.startsWith("supabase_")) {
      logFailure(stage, "supabase_operation_failed", 500, null, null);
      return json(res, 500, {
        error: "MDC YUKTI could not load or save conversation data.",
        code: "SUPABASE_OPERATION_FAILED"
      });
    }

    logFailure(stage, "internal_error", 500, null, null);
    return json(res, 500, {
      error: "The AI tutor could not complete the request.",
      code: "INTERNAL_ERROR"
    });
  }
}
