import { QUESTIONS } from "../data/questions";
import type { Attempt, Branch, Progress, Question, QuestionStatus, QuizDraft } from "../types";

const STORAGE_KEY = "gatewise_state_v1";
const BACKUP_STORAGE_KEY = "gatewise_state_backup_v1";
const LEGACY_PROGRESS_KEY = "gatewise-progress-v1";
const LEGACY_THEME_KEY = "gatewise-theme";
const STATE_VERSION = 2;
const BRANCHES: Branch[] = ["EE", "CS", "EC", "ME", "CE"];
const QUESTION_STATUSES: QuestionStatus[] = ["unvisited", "answered", "answered-review", "review", "skipped"];

export function workspaceStorageKey(userId?: string | null): string {
  const normalized = typeof userId === "string" ? userId.trim() : "";
  return normalized ? `${STORAGE_KEY}:${normalized}` : STORAGE_KEY;
}

/**
 * Creates a one-time backup copy of existing un-scoped workspace data without
 * modifying or deleting the original localStorage key.
 */
export function backupLegacyWorkspaceOnce(): void {
  try {
    const existing = window.localStorage.getItem(STORAGE_KEY);
    if (existing === null) return;
    if (window.localStorage.getItem(BACKUP_STORAGE_KEY) !== null) return;
    window.localStorage.setItem(BACKUP_STORAGE_KEY, existing);
  } catch (error) {
    console.error("Could not back up existing GATEwise workspace data.", error);
  }
}

export type ThemePreference = "dark" | "light";

export interface WorkspaceState {
  progress: Progress;
  theme: ThemePreference;
  draft: QuizDraft | null;
  customQuestions: Question[];
  seenQuestionIds: string[];
}

interface SerializedDraft {
  questionIds: string[];
  questionData?: Question[];
  mode: string;
  index: number;
  answers: QuizDraft["answers"];
  times: QuizDraft["times"];
  marked: string[];
  startedAt: number;
  questionStartedAt: number;
  visitedQuestionIds: string[];
  questionStatus: Record<string, QuestionStatus>;
}

interface SerializedWorkspace {
  version: number;
  progress: Progress;
  theme: ThemePreference;
  draft: SerializedDraft | null;
  customQuestions: Question[];
  seenQuestionIds: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isBranch(value: unknown): value is Branch {
  return typeof value === "string" && BRANCHES.includes(value as Branch);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isAnswer(value: unknown): value is string | string[] {
  return typeof value === "string" || (Array.isArray(value) && value.every((item) => typeof item === "string"));
}

function isStringRecord(value: unknown): value is Record<string, string | string[]> {
  return isRecord(value) && Object.values(value).every(isAnswer);
}

function isNumberRecord(value: unknown): value is Record<string, number> {
  return isRecord(value) && Object.values(value).every((item) => isFiniteNumber(item) && item >= 0);
}

function normalizeQuestion(value: unknown): Question | null {
  if (!isRecord(value)) return null;
  const candidate = value.options === null ? { ...value, options: undefined } : value;
  return isQuestion(candidate) ? candidate : null;
}

function isQuestion(value: unknown): value is Question {
  if (!isRecord(value)) return false;
  return typeof value.id === "string"
    && isBranch(value.branch)
    && typeof value.subject === "string"
    && typeof value.topic === "string"
    && typeof value.subtopic === "string"
    && (value.type === "MCQ" || value.type === "MSQ" || value.type === "NAT")
    && (value.difficulty === "Easy" || value.difficulty === "Medium" || value.difficulty === "Hard")
    && (value.marks === 1 || value.marks === 2)
    && typeof value.prompt === "string"
    && (value.options === undefined || (Array.isArray(value.options) && value.options.every((option) => typeof option === "string")))
    && isAnswer(value.answer)
    && typeof value.explanation === "string"
    && typeof value.isPYQ === "boolean"
    && (value.year === undefined || [2024, 2025, 2026].includes(value.year as number));
}

function isAttempt(value: unknown): value is Attempt {
  if (!isRecord(value)) return false;
  return typeof value.id === "string"
    && typeof value.date === "string"
    && isBranch(value.branch)
    && typeof value.mode === "string"
    && isFiniteNumber(value.score)
    && isFiniteNumber(value.maxScore)
    && isFiniteNumber(value.accuracy)
    && isFiniteNumber(value.totalMs)
    && value.totalMs >= 0
    && Array.isArray(value.questionIds)
    && value.questionIds.every((id) => typeof id === "string")
    && isStringRecord(value.answers)
    && isNumberRecord(value.times)
    && Array.isArray(value.marked)
    && value.marked.every((id) => typeof id === "string")
    && (value.questions === undefined || (Array.isArray(value.questions) && value.questions.every(isQuestion)));
}

function parseProgress(value: unknown): Progress | null {
  if (!isRecord(value) || !isBranch(value.branch) || !Array.isArray(value.attempts)) return null;
  const attempts = value.attempts.filter(isAttempt);
  if (attempts.length !== value.attempts.length) {
    console.error("Some invalid GATEwise test history entries were ignored.");
  }
  return { branch: value.branch, attempts };
}

function serializeDraft(draft: QuizDraft | null): SerializedDraft | null {
  if (!draft) return null;
  return {
    questionIds: draft.questions.map((question) => question.id),
    questionData: draft.questions,
    mode: draft.mode,
    index: draft.index,
    answers: draft.answers,
    times: draft.times,
    marked: draft.marked,
    startedAt: draft.startedAt,
    questionStartedAt: draft.questionStartedAt,
    visitedQuestionIds: [...draft.visitedQuestionIds],
    questionStatus: draft.questionStatus
  };
}

function parseDraft(value: unknown, bank: Question[]): QuizDraft | null {
  if (value === null) return null;
  if (
    !isRecord(value)
    || !Array.isArray(value.questionIds)
    || !value.questionIds.length
    || !value.questionIds.every((id) => typeof id === "string")
    || typeof value.mode !== "string"
    || !Number.isInteger(value.index)
    || (value.index as number) < 0
    || (value.index as number) >= value.questionIds.length
    || !isStringRecord(value.answers)
    || !isNumberRecord(value.times)
    || !Array.isArray(value.marked)
    || !value.marked.every((id) => typeof id === "string")
    || !isFiniteNumber(value.startedAt)
    || !isFiniteNumber(value.questionStartedAt)
    || !Array.isArray(value.visitedQuestionIds)
    || !value.visitedQuestionIds.every((id) => typeof id === "string")
    || !isRecord(value.questionStatus)
  ) {
    console.error("The saved GATEwise practice session was invalid and could not be resumed.");
    return null;
  }

  const questionById = new Map<string, Question>(bank.map((question) => [question.id, question]));
  const rawQuestionIds = value.questionIds as string[];
  const normalizedQuestionData = Array.isArray(value.questionData)
    ? value.questionData.map(normalizeQuestion)
    : null;
  const questionData = normalizedQuestionData && normalizedQuestionData.every((item): item is Question => item !== null)
    ? normalizedQuestionData
    : null;
  const questions = questionData
    ? questionData.length === rawQuestionIds.length
      && questionData.every((question, index) => question.id === rawQuestionIds[index])
      ? questionData
      : []
    : rawQuestionIds.map((id) => questionById.get(id));
  if (questions.some((question) => !question)) {
    console.error("The saved GATEwise practice session references questions that are no longer available.");
    return null;
  }

  const validQuestions = questions as Question[];
  const questionIds = new Set(rawQuestionIds);
  const visitedQuestionIds = new Set((value.visitedQuestionIds as string[]).filter((id) => questionIds.has(id)));
  visitedQuestionIds.add(validQuestions[value.index as number].id);
  const questionStatus: Record<string, QuestionStatus> = {};
  for (const id of questionIds) {
    const status = value.questionStatus[id];
    questionStatus[id] = typeof status === "string" && QUESTION_STATUSES.includes(status as QuestionStatus)
      ? status as QuestionStatus
      : "unvisited";
  }

  return {
    questions: validQuestions,
    mode: value.mode,
    index: value.index as number,
    answers: value.answers,
    times: value.times,
    marked: (value.marked as string[]).filter((id) => questionIds.has(id)),
    startedAt: value.startedAt,
    questionStartedAt: Date.now(),
    visitedQuestionIds,
    questionStatus
  };
}

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch (error) {
    console.error(`Could not read ${key} from local storage.`, error);
    return null;
  }
}

function writeStorage(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch (error) {
    console.error(`Could not save ${key} to local storage.`, error);
    return false;
  }
}

function parseJSON(raw: string, key: string): unknown | null {
  try {
    return JSON.parse(raw) as unknown;
  } catch (error) {
    console.error(`Saved GATEwise data in ${key} is corrupted.`, error);
    return null;
  }
}

function defaultWorkspace(): WorkspaceState {
  return {
    progress: { branch: "EE", attempts: [] },
    theme: "dark",
    draft: null,
    customQuestions: [],
    seenQuestionIds: []
  };
}

function parseWorkspace(value: unknown): WorkspaceState | null {
  if (!isRecord(value) || (value.version !== 1 && value.version !== STATE_VERSION)) return null;
  const progress = parseProgress(value.progress);
  if (!progress || (value.theme !== "dark" && value.theme !== "light")) return null;
  const customQuestions = Array.isArray(value.customQuestions)
    ? value.customQuestions.map(normalizeQuestion).filter((item): item is Question => item !== null)
    : [];
  if (Array.isArray(value.customQuestions) && customQuestions.length !== value.customQuestions.length) {
    console.error("Some invalid imported GATEwise questions were ignored.");
  }
  const archivedQuestions = progress.attempts.flatMap((attempt) => attempt.questions ?? []);
  const bank = [...QUESTIONS, ...customQuestions, ...archivedQuestions];
  const draft = parseDraft(value.draft, bank);
  const savedSeen = Array.isArray(value.seenQuestionIds)
    ? value.seenQuestionIds.filter((id): id is string => typeof id === "string")
    : [];
  const seenQuestionIds = [...new Set([
    ...progress.attempts.flatMap((attempt) => attempt.questionIds),
    ...savedSeen,
    ...(draft ? draft.questions.map((question) => question.id) : [])
  ])];
  return {
    progress,
    theme: value.theme,
    draft,
    customQuestions,
    seenQuestionIds
  };
}

function serializeWorkspace(state: WorkspaceState): SerializedWorkspace {
  return {
    version: STATE_VERSION,
    progress: state.progress,
    theme: state.theme,
    draft: serializeDraft(state.draft),
    customQuestions: state.customQuestions,
    seenQuestionIds: state.seenQuestionIds
  };
}

function backupCorruptRaw(storageKey: string, raw: string): void {
  const backupKey = storageKey === STORAGE_KEY ? BACKUP_STORAGE_KEY : `${storageKey}:backup`;
  try {
    window.localStorage.setItem(backupKey, raw);
  } catch (error) {
    console.error(`Could not back up corrupted data from ${storageKey}.`, error);
  }
}

export function loadWorkspaceState(storageKey: string = STORAGE_KEY): WorkspaceState {
  const saved = readStorage(storageKey);
  if (saved !== null) {
    const parsed = parseJSON(saved, storageKey);
    const workspace = parsed === null ? null : parseWorkspace(parsed);
    if (workspace) return workspace;
    backupCorruptRaw(storageKey, saved);
    console.error(`The saved GATEwise workspace in ${storageKey} is invalid; raw data was backed up before recovery.`);
  }

  // Only guest/default storage migrates legacy un-scoped keys; authenticated
  // account keys never pull data from another account or legacy browser storage.
  if (storageKey !== STORAGE_KEY) {
    const fresh = defaultWorkspace();
    if (saved !== null) {
      saveWorkspaceState(fresh, storageKey);
    }
    return fresh;
  }

  const legacyProgressRaw = readStorage(LEGACY_PROGRESS_KEY);
  const legacyProgressValue = legacyProgressRaw === null ? null : parseJSON(legacyProgressRaw, LEGACY_PROGRESS_KEY);
  const legacyProgress = legacyProgressValue === null ? null : parseProgress(legacyProgressValue);
  const legacyTheme = readStorage(LEGACY_THEME_KEY);
  const recovered: WorkspaceState = {
    ...defaultWorkspace(),
    progress: legacyProgress ?? defaultWorkspace().progress,
    theme: legacyTheme === "light" ? "light" : "dark"
  };

  if (saved !== null || legacyProgressRaw !== null || legacyTheme !== null) {
    saveWorkspaceState(recovered, storageKey);
  }
  return recovered;
}

export function saveWorkspaceState(state: WorkspaceState, storageKey: string = STORAGE_KEY): boolean {
  try {
    const serialized = JSON.stringify(serializeWorkspace(state));
    return writeStorage(storageKey, serialized);
  } catch (error) {
    console.error("Could not serialize GATEwise workspace state.", error);
    return false;
  }
}

export function exportWorkspaceJSON(state: WorkspaceState): string {
  return JSON.stringify({
    ...serializeWorkspace(state),
    exportedAt: new Date().toISOString()
  }, null, 2);
}
