import { QUESTIONS } from "../data/questions";
import type { Attempt, Branch, Question } from "../types";

const keyFor = (question: Question) => `${question.subject} / ${question.topic} / ${question.subtopic}`;
const answerMatches = (question: Question, answer: string | string[] | undefined): boolean => {
  if (answer === undefined) return false;
  if (Array.isArray(question.answer)) {
    return Array.isArray(answer) &&
      [...question.answer].sort().join("|") === [...answer].sort().join("|");
  }
  if (question.type === "NAT") {
    const expected = Number(question.answer);
    const actual = Number(Array.isArray(answer) ? answer[0] : answer);
    return Number.isFinite(actual) && Math.abs(actual - expected) <= Math.max(0.01, Math.abs(expected) * 0.01);
  }
  return !Array.isArray(answer) && answer === question.answer;
};

export function buildCoachPrompt(branch: Branch, attempts: Attempt[], questionBank: Question[] = QUESTIONS): string {
  const archived = attempts.flatMap((attempt) => attempt.questions ?? []);
  const bank = new Map([...QUESTIONS, ...questionBank, ...archived].map((question) => [question.id, question]));
  const branchAttempts = attempts.filter((attempt) => attempt.branch === branch);
  const stats = new Map<string, { attempted: number; correct: number; errors: number; ms: number }>();
  const latest = [...branchAttempts].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
  let totalAttempted = 0;
  let totalCorrect = 0;
  let totalMs = 0;
  const recentMistakes: string[] = [];

  for (const attempt of branchAttempts) {
    for (const id of attempt.questionIds) {
      const question = bank.get(id);
      if (!question) continue;
      const answer = attempt.answers[id];
      const time = attempt.times[id] ?? 0;
      if (answer === undefined || answer === "") continue;
      totalMs += time;
      totalAttempted += 1;
      const correct = answerMatches(question, answer);
      if (correct) totalCorrect += 1;
      const key = keyFor(question);
      const row = stats.get(key) ?? { attempted: 0, correct: 0, errors: 0, ms: 0 };
      row.attempted += 1;
      row.correct += correct ? 1 : 0;
      row.errors += correct ? 0 : 1;
      row.ms += time;
      stats.set(key, row);
    }
  }

  for (const attempt of latest.slice(0, 2)) {
    for (const id of attempt.questionIds) {
      const question = bank.get(id);
      const answer = attempt.answers[id];
      if (question && answer !== undefined && answer !== "" && !answerMatches(question, answer)) {
        const selected = Array.isArray(answer) ? answer.join(", ") : answer;
        recentMistakes.push(`- ${question.subject} → ${question.subtopic}${question.isPYQ ? ` (GATE ${question.year} PYQ)` : ` (${question.difficulty})`}: "${question.prompt}" Your answer: ${selected}; correct: ${Array.isArray(question.answer) ? question.answer.join(", ") : question.answer}.`);
      }
    }
  }

  const weak: string[] = [];
  const strong: string[] = [];
  const slow: string[] = [];
  for (const [key, value] of stats) {
    const accuracy = value.correct / value.attempted;
    const avgSeconds = value.ms / value.attempted / 1000;
    if (accuracy < 0.6 || avgSeconds > 120) {
      weak.push(`- ${key}: ${Math.round(accuracy * 100)}% accuracy, ${value.errors} error(s), ${avgSeconds.toFixed(1)} sec/question across ${value.attempted} attempt(s).`);
    }
    if (accuracy >= 0.8 && avgSeconds <= 120) {
      strong.push(`- ${key}: ${Math.round(accuracy * 100)}% accuracy, ${avgSeconds.toFixed(1)} sec/question.`);
    }
    if (accuracy >= 0.6 && avgSeconds > 120) {
      slow.push(`- ${key}: ${Math.round(accuracy * 100)}% accuracy, but ${avgSeconds.toFixed(1)} sec/question; correct answers are taking too long.`);
    }
  }

  const trend = latest.slice().reverse().map((attempt, index) =>
    `Test ${index + 1} (${new Date(attempt.date).toLocaleDateString()}): ${attempt.score.toFixed(2)}/${attempt.maxScore}`
  );
  const latestAttempt = latest[0];
  const latestContext = latestAttempt
    ? [...new Set(latestAttempt.questionIds.map((id) => bank.get(id)).filter((q): q is Question => Boolean(q)).map((q) =>
        `${q.isPYQ ? `${q.year} PYQ` : q.difficulty} · ${q.subject} / ${q.subtopic}`
      ))].join(", ")
    : "No completed session yet.";

  return `# GATE ${new Date().getFullYear() + 1} ${branch} — AI Coach Progress Brief

## Student progress
- Target: GATE ${new Date().getFullYear() + 1}, ${branch}
- Tests completed: ${branchAttempts.length}
- Questions attempted: ${totalAttempted}
- Overall accuracy: ${totalAttempted ? (100 * totalCorrect / totalAttempted).toFixed(1) : "0.0"}%
- Average solving speed: ${totalAttempted ? (totalMs / totalAttempted / 1000).toFixed(1) : "0.0"} seconds/question
- Recent score trend (oldest to newest): ${trend.length ? trend.join(" → ") : "No tests completed yet"}

## Weak places to diagnose
${weak.length ? weak.join("\n") : "- Not enough evidence of weak topics yet. Use a short diagnostic quiz to collect data."}

## Strong areas
${strong.length ? strong.join("\n") : "- No topic has reached 80% accuracy with good speed yet."}

## Slow / high-risk topics
${slow.length ? slow.join("\n") : "- No clearly identified time-management bottleneck yet."}

## Recent mistakes and PYQ performance
- Latest session coverage: ${latestContext}
${recentMistakes.length ? recentMistakes.slice(0, 8).join("\n") : "- No incorrect answered questions in the two latest sessions."}

## Coaching instructions
Act as a strict, supportive GATE top-rank mentor. Diagnose the weak spots from the evidence above, explain the core concepts behind each missed question, identify traps in the student's reasoning, and prioritize the exact weak sub-topics. Create a realistic, targeted 7-day revision plan with measurable daily goals. Then provide exactly 5 original GATE-style practice questions focused strictly on those weak sub-topics, with answers and concise step-by-step solutions. Do not spend the plan on strong areas unless needed for spaced revision.`;
}
