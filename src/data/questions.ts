import type { Branch, Question } from "../types";
import { CE_STARTER_QUESTIONS } from "./ce_starter";
import { CS_STARTER_QUESTIONS } from "./cs_starter";
import { EC_STARTER_QUESTIONS } from "./ec_starter";
import { EE_APTITUDE_QUESTIONS } from "./ee_aptitude";
import { EE_CIRCUIT_QUESTIONS } from "./ee_circuits";
import { EE_MATH_QUESTIONS } from "./ee_math";
import { EE_MACHINE_QUESTIONS } from "./ee_machines";
import { EE_SYSTEM_QUESTIONS } from "./ee_systems";
import { LEGACY_QUESTIONS } from "./legacyQuestions";
import { ME_STARTER_QUESTIONS } from "./me_starter";

export const BRANCHES: { code: Branch; label: string }[] = [
  { code: "EE", label: "Electrical Engineering" },
  { code: "CS", label: "Computer Science & IT" },
  { code: "EC", label: "Electronics & Communication" },
  { code: "ME", label: "Mechanical Engineering" },
  { code: "CE", label: "Civil Engineering" }
];

export const QUESTIONS: Question[] = [
  ...LEGACY_QUESTIONS,
  ...EE_CIRCUIT_QUESTIONS,
  ...EE_MATH_QUESTIONS,
  ...EE_MACHINE_QUESTIONS,
  ...EE_SYSTEM_QUESTIONS,
  ...EE_APTITUDE_QUESTIONS,
  ...CS_STARTER_QUESTIONS,
  ...EC_STARTER_QUESTIONS,
  ...ME_STARTER_QUESTIONS,
  ...CE_STARTER_QUESTIONS
];

export const subjectsForBranch = (branch: Branch, bank: Question[] = QUESTIONS): string[] =>
  [...new Set(bank.filter((item) => item.branch === branch).map((item) => item.subject))];

export const topicsForSubject = (branch: Branch, subject: string, bank: Question[] = QUESTIONS): string[] =>
  [...new Set(bank.filter((item) => item.branch === branch && item.subject === subject).map((item) => item.topic))];

export const subtopicsForTopic = (branch: Branch, subject: string, topic: string, bank: Question[] = QUESTIONS): string[] =>
  [...new Set(bank.filter((item) => item.branch === branch && item.subject === subject && item.topic === topic).map((item) => item.subtopic))];
