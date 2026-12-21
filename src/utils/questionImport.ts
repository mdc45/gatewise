import type { Branch, Difficulty, Question, QuestionType } from "../types";

const branches: Branch[] = ["EE", "CS", "EC", "ME", "CE"];
const difficulties: Difficulty[] = ["Easy", "Medium", "Hard"];
const types: QuestionType[] = ["MCQ", "MSQ", "NAT"];
const pyqYears = [2024, 2025, 2026];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredText(value: unknown, label: string, maxLength: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > maxLength) {
    throw new Error(`${label} must be a non-empty string no longer than ${maxLength} characters.`);
  }
  return value.trim();
}

function parseQuestion(value: unknown): Question {
  if (!isRecord(value)) throw new Error("Every question must be a JSON object.");
  const id = requiredText(value.id, "id", 120);
  const branch = value.branch;
  const type = value.type;
  const difficulty = value.difficulty;
  const marks = value.marks;
  const isPYQ = value.isPYQ;
  if (!branches.includes(branch as Branch)) throw new Error(`${id}: branch must be EE, CS, EC, ME, or CE.`);
  if (!types.includes(type as QuestionType)) throw new Error(`${id}: type must be MCQ, MSQ, or NAT.`);
  if (!difficulties.includes(difficulty as Difficulty)) throw new Error(`${id}: difficulty must be Easy, Medium, or Hard.`);
  if (marks !== 1 && marks !== 2) throw new Error(`${id}: marks must be 1 or 2.`);
  if (typeof isPYQ !== "boolean") throw new Error(`${id}: isPYQ must be true or false.`);

  const rawOptions = value.options;
  const options = rawOptions === undefined ? undefined : rawOptions;
  if (options !== undefined && (!Array.isArray(options) || !options.every((option) => typeof option === "string"))) {
    throw new Error(`${id}: options must be an array of strings.`);
  }
  const normalizedOptions = options?.map((option) => option.trim());
  if (type !== "NAT" && (!normalizedOptions || normalizedOptions.length < 2 || normalizedOptions.length > 6)) {
    throw new Error(`${id}: MCQ/MSQ questions need 2 to 6 options.`);
  }
  if (normalizedOptions && new Set(normalizedOptions).size !== normalizedOptions.length) {
    throw new Error(`${id}: options must not contain duplicates.`);
  }

  const rawAnswer = value.correctAnswer ?? value.answer;
  let answer: string | string[];
  if (type === "MSQ") {
    if (!Array.isArray(rawAnswer) || !rawAnswer.length || !rawAnswer.every((item) => typeof item === "string")) {
      throw new Error(`${id}: MSQ correctAnswer must be a non-empty array of option strings.`);
    }
    answer = rawAnswer.map((item) => item.trim());
  } else {
    answer = requiredText(rawAnswer, "correctAnswer", 500);
  }
  if (type !== "NAT" && (!normalizedOptions || (Array.isArray(answer)
    ? answer.some((item) => !normalizedOptions.includes(item))
    : !normalizedOptions.includes(answer)))) {
    throw new Error(`${id}: every correct answer must match an option exactly.`);
  }
  if (type === "NAT" && (Array.isArray(answer) || !Number.isFinite(Number(answer)))) {
    throw new Error(`${id}: NAT correctAnswer must be a finite number.`);
  }

  const year = value.year;
  if (isPYQ && (!Number.isInteger(year) || !pyqYears.includes(year as number))) {
    throw new Error(`${id}: PYQ questions need a supported year (2024, 2025, or 2026).`);
  }
  if (year !== undefined && (!Number.isInteger(year) || !pyqYears.includes(year as number))) {
    throw new Error(`${id}: year is invalid.`);
  }

  return {
    id,
    branch: branch as Branch,
    subject: requiredText(value.subject, `${id} subject`, 120),
    topic: requiredText(value.topic, `${id} topic`, 160),
    subtopic: requiredText(value.subTopic ?? value.subtopic, `${id} subTopic`, 160),
    type: type as QuestionType,
    difficulty: difficulty as Difficulty,
    marks,
    prompt: requiredText(value.prompt, `${id} prompt`, 6000),
    options: normalizedOptions,
    answer,
    explanation: requiredText(value.explanation, `${id} explanation`, 12000),
    isPYQ,
    ...(typeof year === "number" ? { year: year as Question["year"] } : {})
  };
}

export function parseQuestionImport(json: string, existingIds: ReadonlySet<string>): Question[] {
  if (json.length > 2_000_000) throw new Error("The JSON batch is too large (maximum 2 MB).");
  let parsed: unknown;
  try {
    parsed = JSON.parse(json) as unknown;
  } catch {
    throw new Error("Enter valid JSON. You can paste either an array or an object with a questions array.");
  }
  const rawQuestions = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.questions)
      ? parsed.questions
      : null;
  if (!rawQuestions?.length) throw new Error("The JSON must contain at least one question.");
  if (rawQuestions.length > 500) throw new Error("Import up to 500 questions per batch.");

  const imported = rawQuestions.map(parseQuestion);
  const batchIds = new Set<string>();
  for (const question of imported) {
    if (existingIds.has(question.id) || batchIds.has(question.id)) {
      throw new Error(`Duplicate question id "${question.id}". Give each question a unique id and try again.`);
    }
    batchIds.add(question.id);
  }
  return imported;
}

export function buildQuestionGeneratorPrompt(branch: Branch, subject: string, topic: string, subtopic: string): string {
  return `Generate 20 original, accurate GATE-style questions for ${branch}${subject ? ` / ${subject}` : ""}${topic ? ` / ${topic}` : ""}${subtopic ? ` / ${subtopic}` : ""}.

Return ONLY valid JSON in this exact shape:
{
  "questions": [
    {
      "id": "ai-${branch.toLowerCase()}-topic-unique-001",
      "branch": "${branch}",
      "subject": "Subject name",
      "topic": "Topic name",
      "subTopic": "Sub-topic name",
      "type": "MCQ",
      "difficulty": "Medium",
      "marks": 1,
      "prompt": "Question text",
      "options": ["A", "B", "C", "D"],
      "correctAnswer": "A",
      "explanation": "Step-by-step solution with units and a brief note about a common trap.",
      "isPYQ": false
    }
  ]
}

Requirements: use exactly 4 distinct options for MCQ/MSQ; for MSQ, correctAnswer is an array containing every correct option; for NAT, use a numeric string for correctAnswer and omit options. Include complete worked explanations. Make every id unique. Create original practice questions, not copied exam questions. Set isPYQ to false unless the question is verified against a real paper; only then include its year. Do not add markdown fences or text outside the JSON.`;
}
