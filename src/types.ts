export type Branch = "EE" | "CS" | "EC" | "ME" | "CE";
export type QuestionType = "MCQ" | "MSQ" | "NAT";
export type Difficulty = "Easy" | "Medium" | "Hard";

export interface Question {
  id: string;
  branch: Branch;
  subject: string;
  topic: string;
  subtopic: string;
  type: QuestionType;
  difficulty: Difficulty;
  marks: 1 | 2;
  prompt: string;
  options?: string[];
  answer: string | string[];
  explanation: string;
  isPYQ: boolean;
  year?: 2024 | 2025 | 2026;
}

export type QuestionStatus = "unvisited" | "answered" | "answered-review" | "review" | "skipped";

export interface Attempt {
  id: string;
  date: string;
  branch: Branch;
  mode: string;
  score: number;
  maxScore: number;
  accuracy: number;
  totalMs: number;
  questionIds: string[];
  answers: Record<string, string | string[]>;
  times: Record<string, number>;
  marked: string[];
  questions?: Question[];
}

export interface Progress {
  branch: Branch;
  attempts: Attempt[];
}

export interface QuizDraft {
  questions: Question[];
  mode: string;
  index: number;
  answers: Record<string, string | string[]>;
  times: Record<string, number>;
  marked: string[];
  startedAt: number;
  questionStartedAt: number;
  visitedQuestionIds: Set<string>;
  questionStatus: Record<string, QuestionStatus>;
}
