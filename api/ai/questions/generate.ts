import { createHash } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { authenticateBearer, isAuthorizedAdmin } from "../../_lib/auth.js";
import { callGroq, resolveGroqModel } from "../../_lib/providers/groq.js";
import { ProviderError } from "../../_lib/providers/types.js";
import { getSupabaseAdmin } from "../../_lib/supabaseAdmin.js";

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

interface GeneratedQuestion {
  question_text: string;
  options: string[] | null;
  correct_answer: string | string[] | number;
  solution_steps: string[];
  explanation: string;
  incorrect_option_notes: Record<string, string>;
  formulas: string[];
}

const MAX_BODY_BYTES = 16 * 1024;
const allowedBranches = new Set(["EE", "CS", "EC", "ME", "CE"]);
const allowedDifficulties = new Set(["easy", "medium", "difficult", "advanced"]);
const allowedTypes = new Set(["MCQ", "MSQ", "NAT"]);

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

function normalizeHashText(text: string) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseJsonArray(text: string): unknown[] {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "");
  const parsed = JSON.parse(cleaned) as unknown;
  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === "object" && "questions" in parsed) {
    const questions = (parsed as { questions?: unknown }).questions;
    if (Array.isArray(questions)) return questions;
  }
  throw new Error("The provider did not return a JSON question array.");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validAnswer(type: string, answer: unknown, options: unknown): boolean {
  if (type === "MSQ") {
    return Array.isArray(answer)
      && answer.length > 1
      && answer.every((item) => typeof item === "string")
      && Array.isArray(options)
      && answer.every((item) => options.includes(item));
  }
  if (type === "MCQ") {
    return typeof answer === "string"
      && Array.isArray(options)
      && options.includes(answer);
  }
  return typeof answer === "string" || typeof answer === "number";
}

function validateQuestion(value: unknown, type: string): GeneratedQuestion | null {
  if (!isRecord(value)) return null;
  const questionText = typeof value.question_text === "string" ? value.question_text.trim() : "";
  const options = value.options;
  const answer = value.correct_answer;
  if (questionText.length < 20) return null;

  if (type === "NAT") {
    if (options !== null && options !== undefined) return null;
  } else {
    if (!Array.isArray(options) || options.length !== 4) return null;
    if (!options.every((item) => typeof item === "string" && item.trim())) return null;
  }
  if (!validAnswer(type, answer, options)) return null;

  if (!Array.isArray(value.solution_steps) || !value.solution_steps.every((item) => typeof item === "string")) return null;
  if (typeof value.explanation !== "string" || !value.explanation.trim()) return null;
  if (!isRecord(value.incorrect_option_notes) && type !== "NAT") return null;
  if (!Array.isArray(value.formulas) || !value.formulas.every((item) => typeof item === "string")) return null;

  return {
    question_text: questionText,
    options: type === "NAT" ? null : (options as string[]),
    correct_answer: answer as string | string[] | number,
    solution_steps: value.solution_steps as string[],
    explanation: value.explanation,
    incorrect_option_notes: type === "NAT" ? {} : value.incorrect_option_notes as Record<string, string>,
    formulas: value.formulas as string[]
  };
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

  if (!isAuthorizedAdmin(auth.user)) {
    return json(res, 403, {
      error: "Admin access is required to generate questions.",
      code: "ADMIN_REQUIRED"
    });
  }

  const parsedBody = parseRequestBody(req.body);
  if (!parsedBody.ok) {
    return json(res, 400, { error: "Invalid JSON request body.", code: "INVALID_JSON" });
  }
  const body = parsedBody.body;
  const requestedProvider = typeof body.provider === "string" ? body.provider.trim().toLowerCase() : "groq";
  if (requestedProvider !== "groq") {
    return json(res, 400, {
      error: "MDC Question Creator supports Groq only.",
      code: "UNSUPPORTED_PROVIDER"
    });
  }
  const branch = typeof body.branch === "string" ? body.branch.trim().toUpperCase() : "";
  const subject = typeof body.subject === "string" ? body.subject.trim() : "";
  const topic = typeof body.topic === "string" ? body.topic.trim() : "";
  const difficulty = typeof body.difficulty === "string" ? body.difficulty.trim().toLowerCase() : "";
  const marks = body.marks === 2 ? 2 : 1;
  const questionType = typeof body.question_type === "string" ? body.question_type.trim().toUpperCase() : "";
  const count = Math.min(10, Math.max(1, Number.isInteger(body.count) ? Number(body.count) : 5));
  const modelName = resolveGroqModel();

  if (!allowedBranches.has(branch) || !subject || !topic) {
    return json(res, 400, { error: "branch, subject, and topic are required." });
  }
  if (!allowedDifficulties.has(difficulty) || !allowedTypes.has(questionType)) {
    return json(res, 400, { error: "Invalid difficulty or question_type." });
  }

  const admin = getSupabaseAdmin();
  const { data: topicRow } = await admin
    .from("question_topics")
    .select("id")
    .eq("branch", branch)
    .eq("subject", subject)
    .eq("topic", topic)
    .maybeSingle();

  const { data: job, error: jobError } = await admin
    .from("question_generation_jobs")
    .insert({
      requested_by: auth.user.id,
      provider: "groq",
      model_name: modelName,
      branch,
      subject,
      topic,
      difficulty,
      requested_count: count,
      inserted_count: 0,
      duplicate_count: 0,
      status: "running"
    })
    .select("id")
    .single();

  if (jobError || !job) return json(res, 500, { error: "Could not create the generation job." });
  const jobId = job.id as string;

  try {
    const systemPrompt = [
      "You are a strict GATE question author.",
      'Return only a valid JSON object with a single top-level key "questions" containing an array of question objects.',
      "Generate original GATE-style practice questions, never official or verified PYQs.",
      "Use exact keys inside each question object: question_text, options, correct_answer, solution_steps, explanation, incorrect_option_notes, formulas.",
      "For NAT, options must be null and correct_answer must be a number or numeric string.",
      "For MCQ, options must contain exactly 4 strings and correct_answer must exactly match one option.",
      "For MSQ, options must contain exactly 4 strings and correct_answer must be an array containing more than one exact option.",
      "Include concise step-by-step solution strings, formula strings, and incorrect-option notes for MCQ/MSQ.",
      `Generate exactly ${count} questions for branch ${branch}, subject ${subject}, topic ${topic}, difficulty ${difficulty}, marks ${marks}, type ${questionType}.`
    ].join("\n");

    const providerResult = await callGroq({
      systemPrompt,
      messages: [{ role: "user", content: "Generate the questions JSON object now." }],
      jsonMode: true
    });

    const parsed = parseJsonArray(providerResult.text);
    let duplicateCount = 0;
    let skippedCount = 0;
    const candidates: Array<GeneratedQuestion & { content_hash: string }> = [];

    for (const item of parsed) {
      const validated = validateQuestion(item, questionType);
      if (!validated) {
        skippedCount += 1;
        continue;
      }
      const hash = createHash("sha256").update(normalizeHashText(validated.question_text)).digest("hex");
      candidates.push({ ...validated, content_hash: hash });
    }

    const candidateHashes = [...new Set(candidates.map((item) => item.content_hash))];
    let existingRows: Array<{ content_hash: string }> = [];
    if (candidateHashes.length) {
      const { data: existing, error: existingError } = await admin
        .from("questions")
        .select("content_hash")
        .in("content_hash", candidateHashes);
      if (existingError) throw existingError;
      existingRows = (existing ?? []) as Array<{ content_hash: string }>;
    }
    const existingHashes = new Set<string>(existingRows.map((row) => row.content_hash));
    const seenHashes = new Set<string>(existingHashes);
    const rows = [];

    for (const candidate of candidates) {
      if (seenHashes.has(candidate.content_hash)) {
        duplicateCount += 1;
        continue;
      }
      seenHashes.add(candidate.content_hash);
      rows.push({
        topic_id: topicRow?.id ?? null,
        branch,
        subject,
        topic,
        question_type: questionType,
        difficulty,
        marks,
        question_text: candidate.question_text,
        options: candidate.options,
        correct_answer: candidate.correct_answer,
        solution_steps: candidate.solution_steps,
        explanation: candidate.explanation,
        incorrect_option_notes: candidate.incorrect_option_notes,
        formulas: candidate.formulas,
        source: "ai_generated",
        pyq_year: null,
        content_hash: candidate.content_hash,
        status: "pending",
        validation_notes: null,
        provider: "groq",
        model_name: providerResult.model
      });
    }

    let insertedRows: unknown[] = [];
    if (rows.length) {
      const { data, error } = await admin
        .from("questions")
        .insert(rows)
        .select("id, question_text, question_type, difficulty, marks, source, status");
      if (error) throw error;
      insertedRows = data ?? [];
    }

    await admin
      .from("question_generation_jobs")
      .update({
        inserted_count: insertedRows.length,
        duplicate_count: duplicateCount,
        status: "completed",
        completed_at: new Date().toISOString()
      })
      .eq("id", jobId);

    return json(res, 200, {
      jobId,
      insertedCount: insertedRows.length,
      duplicateCount,
      skippedCount,
      questions: insertedRows
    });
  } catch (error) {
    const isProviderError = error instanceof ProviderError;
    const isMalformedJson = error instanceof SyntaxError;
    const errorCode = isProviderError
      ? error.code
      : isMalformedJson
        ? "PROVIDER_MALFORMED_RESPONSE"
        : "QUESTION_GENERATION_FAILED";
    const status = isProviderError ? error.httpStatus : 502;
    const clientMessage = isProviderError
      ? error.message
      : isMalformedJson
        ? "Groq returned malformed question JSON. Please try again."
        : "Question generation failed.";

    console.error("[questions/generate]", JSON.stringify({
      provider: "groq",
      code: errorCode,
      httpStatus: status,
      upstreamStatus: isProviderError ? error.upstreamStatus : null,
      upstreamCode: isProviderError ? error.upstreamCode : null
    }));

    await admin
      .from("question_generation_jobs")
      .update({
        status: "failed",
        error_message: errorCode,
        completed_at: new Date().toISOString()
      })
      .eq("id", jobId);

    return json(res, status, { error: clientMessage, code: errorCode });
  }
}
