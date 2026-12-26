import { createHash } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { authenticateBearer } from "../../_lib/auth";
import { callGemini } from "../../_lib/providers/gemini";
import { callGroq } from "../../_lib/providers/groq";
import { getSupabaseAdmin } from "../../_lib/supabaseAdmin";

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
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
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
    if (!Array.isArray(options) || options.length !== (type === "MCQ" ? 4 : 4)) return null;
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

  const body = isRecord(req.body) ? req.body : {};
  const branch = typeof body.branch === "string" ? body.branch.trim().toUpperCase() : "";
  const subject = typeof body.subject === "string" ? body.subject.trim() : "";
  const topic = typeof body.topic === "string" ? body.topic.trim() : "";
  const difficulty = typeof body.difficulty === "string" ? body.difficulty.trim().toLowerCase() : "";
  const marks = body.marks === 2 ? 2 : 1;
  const questionType = typeof body.question_type === "string" ? body.question_type.trim().toUpperCase() : "";
  const provider = typeof body.provider === "string" ? body.provider.trim().toLowerCase() : "gemini";
  const count = Math.min(10, Math.max(1, Number.isInteger(body.count) ? Number(body.count) : 5));

  if (!allowedBranches.has(branch) || !subject || !topic) {
    return json(res, 400, { error: "branch, subject, and topic are required." });
  }
  if (!allowedDifficulties.has(difficulty) || !allowedTypes.has(questionType)) {
    return json(res, 400, { error: "Invalid difficulty or question_type." });
  }
  if (provider !== "gemini" && provider !== "groq") {
    return json(res, 400, { error: "provider must be gemini or groq." });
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
      provider,
      model_name: provider === "gemini" ? "gemini-2.5-flash" : "llama-3.3-70b-versatile",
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
      "You are a strict GATE Electrical Engineering question author.",
      "Return only valid JSON.",
      "Generate original GATE-style practice questions, never official or verified PYQs.",
      "Use exact keys: question_text, options, correct_answer, solution_steps, explanation, incorrect_option_notes, formulas.",
      "For NAT, options must be null and correct_answer must be a number or numeric string.",
      "For MCQ, options must contain exactly 4 strings and correct_answer must exactly match one option.",
      "For MSQ, options must contain exactly 4 strings and correct_answer must be an array containing more than one exact option.",
      "Include concise step-by-step solution strings, formula strings, and incorrect-option notes for MCQ/MSQ.",
      `Generate exactly ${count} questions for branch ${branch}, subject ${subject}, topic ${topic}, difficulty ${difficulty}, marks ${marks}, type ${questionType}.`
    ].join("\n");

    const providerResult = provider === "gemini"
      ? await callGemini({ systemPrompt, messages: [{ role: "user", content: "Generate the questions now." }], jsonMode: true })
      : await callGroq({ systemPrompt, messages: [{ role: "user", content: "Generate the questions now." }], jsonMode: true });
    if (!providerResult.text) throw new Error("The provider returned an empty response.");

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
    const { data: existing } = candidateHashes.length
      ? await admin.from("questions").select("content_hash").in("content_hash", candidateHashes)
      : { data: [] };
    const existingHashes = new Set((existing ?? []).map((row) => row.content_hash as string));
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
        provider,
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
    const message = error instanceof Error ? error.message : "AI question generation failed.";
    await admin
      .from("question_generation_jobs")
      .update({
        status: "failed",
        error_message: message,
        completed_at: new Date().toISOString()
      })
      .eq("id", jobId);

    const status = typeof (error as { status?: unknown })?.status === "number"
      ? (error as { status: number }).status
      : 502;
    if (status === 429) return json(res, 429, { error: "The AI provider quota is exhausted.", code: "QUOTA_EXHAUSTED" });
    if (status === 503) return json(res, 503, { error: "The selected AI provider is not configured.", code: "PROVIDER_NOT_CONFIGURED" });
    return json(res, status >= 400 && status < 600 ? status : 502, { error: "Question generation failed." });
  }
}
