import type { Attempt, Branch, Difficulty, Question } from "../types";
import { generateDynamicQuestions } from "./dynamicGenerator";

export interface QuestionSelection {
  bank: Question[];
  attempts: Attempt[];
  seenIds: ReadonlySet<string>;
  branch: Branch;
  count: number;
  difficulty?: Difficulty;
  subject?: string;
  topic?: string;
  subtopic?: string;
  pyqOnly?: boolean;
  year?: number;
  retryMissed?: boolean;
}

function randomIndex(max: number): number {
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    const range = max + 1;
    const limit = Math.floor(0x100000000 / range) * range;
    const value = new Uint32Array(1);
    do crypto.getRandomValues(value); while (value[0] >= limit);
    return value[0] % range;
  }
  return Math.floor(Math.random() * (max + 1));
}

function shuffle<T>(values: T[]): T[] {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = randomIndex(index);
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }
  return result;
}

function isCorrect(question: Question, answer: string | string[] | undefined): boolean {
  if (answer === undefined) return false;
  if (Array.isArray(question.answer)) {
    return Array.isArray(answer)
      && [...question.answer].sort().join("|") === [...answer].sort().join("|");
  }
  if (question.type === "NAT") {
    const actual = Number(Array.isArray(answer) ? answer[0] : answer);
    const expected = Number(question.answer);
    return Number.isFinite(actual) && Math.abs(actual - expected) <= Math.max(0.01, Math.abs(expected) * 0.01);
  }
  return !Array.isArray(answer) && answer === question.answer;
}

function matches(question: Question, selection: QuestionSelection): boolean {
  return question.branch === selection.branch
    && (!selection.difficulty || question.difficulty === selection.difficulty)
    && (!selection.subject || question.subject === selection.subject)
    && (!selection.topic || question.topic === selection.topic)
    && (!selection.subtopic || question.subtopic === selection.subtopic)
    && (!selection.pyqOnly || question.isPYQ)
    && (selection.year === undefined || question.year === selection.year);
}

function retryOrder(selection: QuestionSelection, bank: Map<string, Question>): Question[] {
  const previous = new Map<string, { incorrect: boolean; oldest: number }>();
  for (const attempt of selection.attempts) {
    for (const id of attempt.questionIds) {
      const question = bank.get(id);
      const answer = attempt.answers[id];
      if (!question || answer === undefined || answer === "" || (Array.isArray(answer) && !answer.length)) continue;
      const existing = previous.get(id);
      previous.set(id, {
        incorrect: (existing?.incorrect ?? false) || !isCorrect(question, answer),
        oldest: Math.min(existing?.oldest ?? Number.POSITIVE_INFINITY, Date.parse(attempt.date) || 0)
      });
    }
  }
  return [...previous.entries()]
    .filter(([id]) => {
      const question = bank.get(id);
      return question !== undefined && matches(question, selection);
    })
    .sort((a, b) => Number(b[1].incorrect) - Number(a[1].incorrect) || a[1].oldest - b[1].oldest)
    .map(([id]) => bank.get(id))
    .filter((question): question is Question => question !== undefined);
}

function shuffledQuestion(question: Question): Question {
  return { ...question, options: question.options ? shuffle(question.options) : undefined };
}

export function selectQuestions(selection: QuestionSelection): Question[] {
  const bankById = new Map(selection.bank.map((question) => [question.id, question]));
  const matching = selection.bank.filter((question) => matches(question, selection));
  const unseen = shuffle(matching.filter((question) => !selection.seenIds.has(question.id)));
  const chosen: Question[] = [];
  const chosenIds = new Set<string>();
  const add = (question: Question) => {
    if (chosen.length >= selection.count || chosenIds.has(question.id)) return;
    chosen.push(shuffledQuestion(question));
    chosenIds.add(question.id);
  };

  if (selection.retryMissed) {
    retryOrder(selection, bankById).forEach(add);
  }
  unseen.forEach(add);

  if (chosen.length < selection.count && !selection.pyqOnly) {
    const generated = generateDynamicQuestions({
      branch: selection.branch,
      subject: selection.subject,
      topic: selection.topic,
      subtopic: selection.subtopic,
      difficulty: selection.difficulty
    }, selection.count - chosen.length);
    generated.forEach(add);
  } else if (chosen.length < selection.count && selection.pyqOnly) {
    retryOrder(selection, bankById).forEach(add);
  }

  return shuffle(chosen);
}
