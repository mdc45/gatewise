import type { Question } from "../types";

export function seededQuestion(id: string, question: Omit<Question, "id">): Question {
  return { id, ...question };
}
