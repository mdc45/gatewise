import type { IncomingHttpHeaders } from "node:http";
import { authenticateBearer } from "./_lib/auth";
import { callGemini } from "./_lib/providers/gemini";
import { callGroq } from "./_lib/providers/groq";
import { getSupabaseAdmin } from "./_lib/supabaseAdmin";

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

function json(res: ApiResponse, status: number, body: unknown) {
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  return res.status(status).json(body);
}

function configureCors(res: ApiResponse) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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

  const auth = await authenticateBearer(req.headers.authorization);
  if (!auth.user) return json(res, auth.status ?? 401, { error: auth.error });

  const body = isRecord(req.body) ? req.body : {};
  const message = typeof body.message === "string" ? body.message.trim().slice(0, MAX_MESSAGE_LENGTH) : "";
  const provider = typeof body.provider === "string" ? body.provider.trim().toLowerCase() : "gemini";
  const conversationId = typeof body.conversationId === "string" ? body.conversationId.trim() : "";
  if (!message) return json(res, 400, { error: "message is required." });
  if (provider !== "gemini" && provider !== "groq") {
    return json(res, 400, { error: "provider must be gemini or groq." });
  }

  const admin = getSupabaseAdmin();
  let activeConversationId = conversationId;

  try {
    if (activeConversationId) {
      const { data: conversation, error } = await admin
        .from("ai_conversations")
        .select("id, branch")
        .eq("id", activeConversationId)
        .eq("user_id", auth.user.id)
        .maybeSingle();
      if (error) throw error;
      if (!conversation) return json(res, 404, { error: "Conversation not found." });
    } else {
      const { data: profile } = await admin
        .from("profiles")
        .select("branch")
        .eq("id", auth.user.id)
        .maybeSingle();
      const branch = typeof profile?.branch === "string" ? profile.branch : "EE";
      const { data: conversation, error } = await admin
        .from("ai_conversations")
        .insert({ user_id: auth.user.id, title: "MDC GATE Tutor", branch })
        .select("id")
        .single();
      if (error || !conversation) throw error ?? new Error("Could not create conversation.");
      activeConversationId = conversation.id as string;
    }

    await admin
      .from("ai_messages")
      .insert({
        conversation_id: activeConversationId,
        role: "user",
        content: message,
        provider,
        model_name: provider === "gemini" ? "gemini-2.5-flash" : "llama-3.3-70b-versatile"
      });

    const { data: profile } = await admin
      .from("profiles")
      .select("branch")
      .eq("id", auth.user.id)
      .maybeSingle();
    const branch = typeof profile?.branch === "string" ? profile.branch : "EE";

    const { data: sessions, error: sessionsError } = await admin
      .from("test_sessions")
      .select("branch,score,max_score,accuracy,total_ms,question_ids,answers,times,completed_at")
      .eq("user_id", auth.user.id)
      .eq("branch", branch)
      .order("completed_at", { ascending: false })
      .limit(10);
    if (sessionsError) throw sessionsError;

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
      `Branch: ${branch}`,
      `Recent test sessions (${recentSessions.length}): ${recentSessions.length ? recentSessions.join(" | ") : "No completed test sessions available."}`,
      `Recent question attempts (${weakAttemptSummary.length}): ${weakAttemptSummary.length ? weakAttemptSummary.join(" | ") : "No recent question attempts available."}`,
      "Use only this evidence. Do not invent scores, accuracy, weak topics, or question history."
    ].join("\n");

    const { data: historyRows } = await admin
      .from("ai_messages")
      .select("role,content")
      .eq("conversation_id", activeConversationId)
      .neq("role", "system")
      .order("created_at", { ascending: true })
      .limit(21);
    const history = (historyRows ?? [])
      .filter((row) => row.role === "user" || row.role === "assistant")
      .slice(-20)
      .map((row) => ({
        role: row.role as "user" | "assistant",
        content: row.content as string
      }));

    const systemPrompt = [
      "You are an expert GATE Electrical Engineering tutor for MDC.",
      "Be accurate, supportive, and GATE-focused.",
      "For every numerical problem, format the response with these headings:",
      "1. Given Data",
      "2. Required Quantity",
      "3. Relevant Formula",
      "4. Step-by-Step Solution",
      "5. Final Answer",
      "6. Shortcut Method",
      "7. Common Traps",
      "Support MCQ and MSQ formats correctly.",
      "Clearly label practice questions as AI-generated practice, not verified GATE PYQs.",
      "Use Markdown and LaTeX. Do not claim certainty beyond the supplied evidence.",
      `Real student progress context:\n${progressContext}`
    ].join("\n\n");

    const providerResult = provider === "gemini"
      ? await callGemini({ systemPrompt, messages: history, jsonMode: false })
      : await callGroq({ systemPrompt, messages: history, jsonMode: false });
    if (!providerResult.text) throw new Error("The AI provider returned an empty response.");

    await admin
      .from("ai_messages")
      .insert({
        conversation_id: activeConversationId,
        role: "assistant",
        content: providerResult.text,
        provider,
        model_name: providerResult.model
      });
    await admin
      .from("ai_conversations")
      .update({ updated_at: new Date().toISOString() })
      .eq("id", activeConversationId)
      .eq("user_id", auth.user.id);

    return json(res, 200, {
      conversationId: activeConversationId,
      text: providerResult.text,
      reply: providerResult.text,
      provider,
      model: providerResult.model
    });
  } catch (error) {
    const status = typeof (error as { status?: unknown })?.status === "number"
      ? (error as { status: number }).status
      : 502;
    if (status === 429) return json(res, 429, { error: "The AI provider quota is exhausted.", code: "QUOTA_EXHAUSTED" });
    if (status === 503) return json(res, 503, { error: "The selected AI provider is not configured.", code: "PROVIDER_NOT_CONFIGURED" });
    if (status === 401 || status === 403) return json(res, 502, { error: "The AI provider rejected its credentials.", code: "PROVIDER_AUTH_ERROR" });
    return json(res, status >= 400 && status < 600 ? status : 500, { error: "The AI tutor could not complete the request." });
  }
}
