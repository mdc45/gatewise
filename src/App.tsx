import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Dispatch, FormEvent, ReactNode, SetStateAction } from "react";
import {
  Activity, ArrowLeft, ArrowRight, BookOpen, Check, CheckCircle2, ChevronDown, CircleHelp,
  Clock3, Copy, Download, Flag, Gauge, GraduationCap, ListChecks, LockKeyhole, LogIn,
  LogOut, Mail, Moon, RotateCcw, Sun, Target, Timer, Trophy, Upload, X, Zap
} from "lucide-react";
import {
  Bar, BarChart, CartesianGrid, Cell, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis
} from "recharts";
import { BRANCHES, QUESTIONS, subjectsForBranch, subtopicsForTopic, topicsForSubject } from "./data/questions";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { buildCoachPrompt } from "./lib/coachPrompt";
import { TARGET_EXAM_YEAR } from "./lib/exam";
import {
  backupLegacyWorkspaceOnce,
  exportWorkspaceJSON,
  loadWorkspaceState,
  saveWorkspaceState,
  workspaceStorageKey
} from "./lib/storage";
import { buildQuestionGeneratorPrompt, parseQuestionImport } from "./utils/questionImport";
import { selectQuestions } from "./utils/questionSelection";
import { AiTutor } from "./components/AiTutor";
import { YuktiAgentMark } from "./components/YuktiAgentMark";
import PushpinTearFooter from "./components/PushpinTearFooter";
import type { Attempt, Branch, Difficulty, Progress, Question, QuestionStatus, QuizDraft } from "./types";

interface ProgressContextValue {
  storageKey: string;
  progress: Progress;
  setProgress: Dispatch<SetStateAction<Progress>>;
  initialDraft: QuizDraft | null;
  initialTheme: "dark" | "light";
  customQuestions: Question[];
  setCustomQuestions: Dispatch<SetStateAction<Question[]>>;
  seenQuestionIds: string[];
  setSeenQuestionIds: Dispatch<SetStateAction<string[]>>;
}

const ProgressContext = createContext<ProgressContextValue | null>(null);

function ProgressProvider({ storageKey, children }: { storageKey: string; children: ReactNode }) {
  const [savedState] = useState(() => loadWorkspaceState(storageKey));
  const [progress, setProgress] = useState(savedState.progress);
  const [customQuestions, setCustomQuestions] = useState(savedState.customQuestions);
  const [seenQuestionIds, setSeenQuestionIds] = useState(savedState.seenQuestionIds);
  return (
    <ProgressContext.Provider value={{
      storageKey, progress, setProgress, initialDraft: savedState.draft, initialTheme: savedState.theme,
      customQuestions, setCustomQuestions, seenQuestionIds, setSeenQuestionIds
    }}>
      {children}
    </ProgressContext.Provider>
  );
}

const useProgress = () => {
  const context = useContext(ProgressContext);
  if (!context) throw new Error("ProgressProvider is missing.");
  return context;
};

function usePrefersReducedMotion(): boolean {
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() =>
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
  useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updatePreference = () => setPrefersReducedMotion(mediaQuery.matches);
    mediaQuery.addEventListener("change", updatePreference);
    return () => mediaQuery.removeEventListener("change", updatePreference);
  }, []);
  return prefersReducedMotion;
}

const NAT_NUMBER_PATTERN = /^-?(?:\d+(?:\.\d*)?|\.\d+)$/;
const MAX_NAT_LENGTH = 15;

function hasValidAnswer(question: Question, answer: string | string[] | undefined): boolean {
  if (question.type === "MSQ") return Array.isArray(answer) && answer.length > 0;
  if (Array.isArray(answer) || answer === undefined) return false;
  if (question.type === "NAT" && answer.length > MAX_NAT_LENGTH) return false;
  const normalized = answer.trim();
  if (!normalized) return false;
  return question.type !== "NAT" || NAT_NUMBER_PATTERN.test(normalized);
}

function matchesAnswer(question: Question, answer: string | string[] | undefined): boolean {
  if (!hasValidAnswer(question, answer)) return false;
  if (Array.isArray(question.answer)) {
    return Array.isArray(answer) && [...question.answer].sort().join("|") === [...answer].sort().join("|");
  }
  if (question.type === "NAT") {
    const expected = Number(question.answer);
    const actual = Number(Array.isArray(answer) ? answer[0] : answer);
    return Number.isFinite(actual) && Math.abs(actual - expected) <= Math.max(0.01, Math.abs(expected) * 0.01);
  }
  return !Array.isArray(answer) && answer === question.answer;
}

const QUESTION_STATUS_LABELS: Record<QuestionStatus, string> = {
  unvisited: "Not visited",
  answered: "Answered",
  "answered-review": "Answered & marked for review",
  review: "Marked for review",
  skipped: "Skipped"
};

function getQuestionStatus(draft: QuizDraft, index: number): QuestionStatus {
  const question = draft.questions[index];
  const isMarked = draft.marked.includes(question.id);
  const isAnswered = hasValidAnswer(question, draft.answers[question.id]);
  if (isMarked) return isAnswered ? "answered-review" : "review";
  if (isAnswered) return "answered";
  return draft.visitedQuestionIds.has(question.id) ? "skipped" : draft.questionStatus[question.id] ?? "unvisited";
}

function getQuestionStatusCounts(draft: QuizDraft): Record<QuestionStatus, number> {
  const counts: Record<QuestionStatus, number> = {
    unvisited: 0,
    answered: 0,
    "answered-review": 0,
    review: 0,
    skipped: 0
  };
  draft.questions.forEach((_, index) => { counts[getQuestionStatus(draft, index)] += 1; });
  return counts;
}

function renderInlineMath(text: string): ReactNode {
  return text.split(/(∫_0\^π|\[−cos x\]_0\^π)/g).map((part, index) => {
    if (part === "∫_0^π") {
      return <span className="math-expression" key={index}>∫<sub>0</sub><sup>π</sup></span>;
    }
    if (part === "[−cos x]_0^π") {
      return <span className="math-expression" key={index}>[−cos x]<sub>0</sub><sup>π</sup></span>;
    }
    return part;
  });
}

const formatTime = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  return hours ? `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}` : `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
};

const longTime = (ms: number) => {
  const seconds = Math.floor(ms / 1000);
  const mins = Math.floor(seconds / 60);
  return mins ? `${mins}m ${String(seconds % 60).padStart(2, "0")}s` : `${seconds}s`;
};

function checkpointDraft(draft: QuizDraft, now: number): QuizDraft {
  const activeQuestion = draft.questions[draft.index];
  const elapsed = Math.max(0, now - draft.questionStartedAt);
  return {
    ...draft,
    times: { ...draft.times, [activeQuestion.id]: (draft.times[activeQuestion.id] ?? 0) + elapsed },
    questionStartedAt: now
  };
}

function initialsFor(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] ?? "").join("").toUpperCase() || "G";
}

function App() {
  return <AuthProvider><WorkspaceHost /></AuthProvider>;
}

function WorkspaceHost() {
  const { user, authLoading } = useAuth();
  const [pendingScreen, setPendingScreen] = useState<"ai" | null>(null);
  const storageKey = workspaceStorageKey(user?.isRemote ? user.id : null);

  useEffect(() => {
    backupLegacyWorkspaceOnce();
  }, []);

  return (
    <ProgressProvider key={storageKey} storageKey={storageKey}>
      <Workspace
        authLoading={authLoading}
        pendingScreen={pendingScreen}
        clearPendingScreen={() => setPendingScreen(null)}
        setPendingScreen={setPendingScreen}
      />
    </ProgressProvider>
  );
}

interface WorkspaceProps {
  authLoading: boolean;
  pendingScreen: "ai" | null;
  clearPendingScreen: () => void;
  setPendingScreen: (screen: "ai" | null) => void;
}

function Workspace({ authLoading, pendingScreen, clearPendingScreen, setPendingScreen }: WorkspaceProps) {
  const {
    storageKey, progress, setProgress, initialDraft, initialTheme,
    customQuestions, setCustomQuestions, seenQuestionIds, setSeenQuestionIds
  } = useProgress();
  const {
    user, isSupabaseConfigured, continueAsGuest, signInWithEmail, signUpWithEmail,
    signInWithGoogle, signOut, syncProgress
  } = useAuth();
  const [screen, setScreen] = useState<"home" | "quiz" | "results" | "ai">(() => {
    if (pendingScreen === "ai") return "ai";
    return initialDraft ? "quiz" : "home";
  });
  const [draft, setDraft] = useState<QuizDraft | null>(() => initialDraft);
  const [lastAttempt, setLastAttempt] = useState<Attempt | null>(null);
  const [mode, setMode] = useState<"difficulty" | "topic" | "pyq">("difficulty");
  const [difficulty, setDifficulty] = useState<Difficulty>("Medium");
  const [subject, setSubject] = useState("");
  const [topic, setTopic] = useState("");
  const [subtopic, setSubtopic] = useState("");
  const [drill, setDrill] = useState(false);
  const [year, setYear] = useState("All years");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [reviewFilter, setReviewFilter] = useState("All");
  const [promptOpen, setPromptOpen] = useState(false);
  const [exitConfirm, setExitConfirm] = useState(false);
  const [submitConfirm, setSubmitConfirm] = useState(false);
  const [toast, setToast] = useState("");
  const [tick, setTick] = useState(Date.now());
  const [dark, setDark] = useState(() => initialTheme === "dark");
  const [authOpen, setAuthOpen] = useState(false);
  const [authIntent, setAuthIntent] = useState<"practice" | "retry" | "coach" | "export" | "ai" | null>(null);
  const [guestBannerDismissed, setGuestBannerDismissed] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [authMessage, setAuthMessage] = useState("");
  const [authNotice, setAuthNotice] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authMode, setAuthMode] = useState<"signIn" | "signUp">("signIn");
  const [importOpen, setImportOpen] = useState(false);
  const [importJson, setImportJson] = useState("");
  const [importError, setImportError] = useState("");
  const accountControlRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = dark ? "dark" : "light";
    return () => { delete root.dataset.theme; };
  }, [dark]);

  useEffect(() => {
    if (pendingScreen === "ai") {
      setScreen("ai");
      clearPendingScreen();
    }
  }, [clearPendingScreen, pendingScreen]);

  useEffect(() => {
    if (screen !== "quiz" || !draft) return;
    const timer = window.setInterval(() => setTick(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [screen, draft]);
  useEffect(() => {
    if (authLoading) return;
    const persist = () => {
      const currentDraft = screen === "quiz" && draft ? checkpointDraft(draft, Date.now()) : draft;
      saveWorkspaceState({
        progress, theme: dark ? "dark" : "light", draft: currentDraft,
        customQuestions, seenQuestionIds
      }, storageKey);
    };
    persist();
    if (screen !== "quiz" || !draft) return;
    const interval = window.setInterval(persist, 1000);
    window.addEventListener("pagehide", persist);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("pagehide", persist);
    };
  }, [authLoading, customQuestions, dark, draft, progress, screen, seenQuestionIds, storageKey]);
  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(""), 3000);
    return () => window.clearTimeout(timeout);
  }, [toast]);
  useEffect(() => {
    const elements = document.querySelectorAll<HTMLElement>(".scroll-reveal");
    if (!("IntersectionObserver" in window)) {
      elements.forEach((element) => element.classList.add("is-visible"));
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -24px 0px" });
    elements.forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, [screen, promptOpen]);
  useEffect(() => {
    if (!exitConfirm) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setExitConfirm(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [exitConfirm]);
  useEffect(() => {
    if (!submitConfirm) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSubmitConfirm(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [submitConfirm]);
  useEffect(() => {
    if (!accountMenuOpen) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (event.target instanceof Node && !accountControlRef.current?.contains(event.target)) {
        setAccountMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", closeOnOutsideClick);
    return () => document.removeEventListener("mousedown", closeOnOutsideClick);
  }, [accountMenuOpen]);

  const branch = progress.branch;
  const isSignedIn = Boolean(user?.isRemote || (!isSupabaseConfigured && user && user.provider !== "guest"));
  const questionBank = useMemo(() => {
    const all = [
      ...QUESTIONS,
      ...customQuestions,
      ...progress.attempts.flatMap((attempt) => attempt.questions ?? []),
      ...(draft?.questions ?? [])
    ];
    return [...new Map(all.map((question) => [question.id, question])).values()];
  }, [customQuestions, draft?.questions, progress.attempts]);
  const subjects = useMemo(() => subjectsForBranch(branch, questionBank), [branch, questionBank]);
  const topics = useMemo(() => subject ? topicsForSubject(branch, subject, questionBank) : [], [branch, questionBank, subject]);
  const subtopics = useMemo(() => subject && topic ? subtopicsForTopic(branch, subject, topic, questionBank) : [], [branch, questionBank, subject, topic]);
  const setBranch = (next: Branch) => {
    setProgress((current) => ({ ...current, branch: next }));
    setSubject(subjectsForBranch(next, questionBank)[0] ?? "");
    setTopic("");
    setSubtopic("");
  };

  const remoteUserId = user?.isRemote ? user.id : null;
  const showToast = (message: string) => setToast(message);
  useEffect(() => {
    if (authLoading || !remoteUserId) return;
    if (storageKey !== workspaceStorageKey(remoteUserId)) return;
    void syncProgress(progress).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : "Could not sync your progress.";
      showToast(`Supabase sync failed: ${message}`);
    });
  }, [authLoading, progress, remoteUserId, storageKey, syncProgress]);

  const startQuiz = (selected: Question[], label: string) => {
    if (!selected.length) {
      showToast("No questions match those filters yet.");
      return;
    }
    const now = Date.now();
    const questionStatus: Record<string, QuestionStatus> = {};
    selected.forEach((question) => { questionStatus[question.id] = "unvisited"; });
    setSeenQuestionIds((current) => [...new Set([...current, ...selected.map((question) => question.id)])]);
    setDraft({
      questions: selected, mode: label, index: 0, answers: {}, times: {}, marked: [],
      startedAt: now, questionStartedAt: now, visitedQuestionIds: new Set([selected[0].id]), questionStatus
    });
    setPaletteOpen(false);
    setScreen("quiz");
  };

  const startChosenMode = (retryMissed = false) => {
    if (mode === "difficulty") {
      const selected = selectQuestions({
        bank: questionBank, attempts: progress.attempts, seenIds: new Set(seenQuestionIds), branch,
        difficulty, count: 10, retryMissed
      });
      startQuiz(selected, `${difficulty} practice`);
    } else if (mode === "topic") {
      if (drill && !subtopic) {
        showToast("Choose a sub-topic for a quick drill.");
        return;
      }
      const selected = selectQuestions({
        bank: questionBank, attempts: progress.attempts, seenIds: new Set(seenQuestionIds), branch,
        subject, topic: topic || undefined, subtopic: drill ? subtopic : undefined,
        count: drill ? 3 : 10, retryMissed
      });
      startQuiz(selected, `${drill ? "Quick drill" : "Topic mix"} · ${topic || subject}`);
    } else {
      const selected = selectQuestions({
        bank: questionBank, attempts: progress.attempts, seenIds: new Set(seenQuestionIds), branch,
        pyqOnly: true, year: year === "All years" ? undefined : Number(year), count: 10, retryMissed
      });
      startQuiz(selected, `PYQ paper · ${year}`);
    }
  };

  const moveTo = (nextIndex: number) => {
    if (!draft || nextIndex < 0 || nextIndex >= draft.questions.length || nextIndex === draft.index) return;
    const now = Date.now();
    setDraft((current) => {
      if (!current) return current;
      const currentQuestion = current.questions[current.index];
      const elapsed = Math.max(0, now - current.questionStartedAt);
      const status = { ...current.questionStatus };
      const visitedQuestionIds = new Set(current.visitedQuestionIds);
      visitedQuestionIds.add(current.questions[nextIndex].id);
      const answered = hasValidAnswer(currentQuestion, current.answers[currentQuestion.id]);
      status[currentQuestion.id] = current.marked.includes(currentQuestion.id)
        ? answered ? "answered-review" : "review"
        : answered ? "answered" : "skipped";
      return {
        ...current,
        index: nextIndex,
        questionStartedAt: now,
        times: { ...current.times, [currentQuestion.id]: (current.times[currentQuestion.id] ?? 0) + elapsed },
        visitedQuestionIds,
        questionStatus: status
      };
    });
    setPaletteOpen(false);
  };

  const selectAnswer = (value: string) => {
    if (!draft) return;
    setDraft((current) => {
      if (!current) return current;
      const question = current.questions[current.index];
      let answer: string | string[] = value;
      if (question.type === "MSQ") {
        const selected = Array.isArray(current.answers[question.id]) ? current.answers[question.id] as string[] : [];
        answer = selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value];
      }
      const answers = { ...current.answers, [question.id]: answer };
      const answered = hasValidAnswer(question, answer);
      const status = {
        ...current.questionStatus,
        [question.id]: current.marked.includes(question.id)
          ? answered ? "answered-review" as const : "review" as const
          : answered ? "answered" as const : current.questionStatus[question.id] === "unvisited" ? "unvisited" as const : "skipped" as const
      };
      return { ...current, answers, questionStatus: status };
    });
  };

  const clearAnswer = () => {
    if (!draft) return;
    const id = draft.questions[draft.index].id;
    setDraft((current) => {
      if (!current) return current;
      const answers = { ...current.answers };
      delete answers[id];
      const status = { ...current.questionStatus, [id]: current.marked.includes(id) ? "review" as const : "skipped" as const };
      return { ...current, answers, questionStatus: status };
    });
  };

  const toggleReview = () => {
    if (!draft) return;
    const id = draft.questions[draft.index].id;
    setDraft((current) => {
      if (!current) return current;
      const question = current.questions[current.index];
      const marked = current.marked.includes(id) ? current.marked.filter((item) => item !== id) : [...current.marked, id];
      const answered = hasValidAnswer(question, current.answers[id]);
      const status: QuestionStatus = marked.includes(id)
        ? answered ? "answered-review" : "review"
        : answered ? "answered" : "skipped";
      return { ...current, marked, questionStatus: { ...current.questionStatus, [id]: status } };
    });
  };

  const submitQuiz = () => {
    if (!draft) return;
    const now = Date.now();
    const currentQuestion = draft.questions[draft.index];
    const times = { ...draft.times, [currentQuestion.id]: (draft.times[currentQuestion.id] ?? 0) + Math.max(0, now - draft.questionStartedAt) };
    let score = 0;
    let correct = 0;
    let answered = 0;
    const submittedAnswers: Attempt["answers"] = {};
    for (const question of draft.questions) {
      const answer = draft.answers[question.id];
      if (answer === undefined || !hasValidAnswer(question, answer)) continue;
      submittedAnswers[question.id] = answer;
      answered += 1;
      if (matchesAnswer(question, answer)) {
        correct += 1;
        score += question.marks;
      } else if (question.type === "MCQ") {
        score -= question.marks / 3;
      }
    }
    const totalMs = Object.values(times).reduce((sum, value) => sum + value, 0);
    const attempt: Attempt = {
      id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
      date: new Date(now).toISOString(),
      branch,
      mode: draft.mode,
      score,
      maxScore: draft.questions.reduce((sum, question) => sum + question.marks, 0),
      accuracy: answered ? correct / answered : 0,
      totalMs,
      questionIds: draft.questions.map((question) => question.id),
      questions: draft.questions,
      answers: submittedAnswers,
      times,
      marked: draft.marked
    };
    const updatedProgress = { ...progress, attempts: [...progress.attempts, attempt] };
    saveWorkspaceState({
      progress: updatedProgress, theme: dark ? "dark" : "light", draft: null,
      customQuestions, seenQuestionIds
    }, storageKey);
    setProgress(updatedProgress);
    setLastAttempt(attempt);
    setDraft(null);
    setReviewFilter("All");
    setScreen("results");
  };
  const requestSubmit = () => setSubmitConfirm(true);
  const confirmSubmit = () => {
    setSubmitConfirm(false);
    submitQuiz();
  };

  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
  };

  const currentQuestion = draft?.questions[draft.index];
  const currentElapsed = draft && currentQuestion
    ? (draft.times[currentQuestion.id] ?? 0) + Math.max(0, tick - draft.questionStartedAt)
    : 0;
  const sessionElapsed = draft
    ? Object.values(draft.times).reduce((sum, value) => sum + value, 0) + Math.max(0, tick - draft.questionStartedAt)
    : 0;
  const questionLookup = useMemo(() => new Map(questionBank.map((question) => [question.id, question])), [questionBank]);
  const attemptQuestions = lastAttempt
    ? lastAttempt.questions ?? lastAttempt.questionIds.map((id) => questionLookup.get(id)).filter((item): item is Question => Boolean(item))
    : [];
  const coachPrompt = useMemo(() => buildCoachPrompt(branch, progress.attempts, questionBank), [branch, progress.attempts, questionBank]);
  const allBranchAttempts = progress.attempts.filter((attempt) => attempt.branch === branch);
  const canRetryMissed = useMemo(() => allBranchAttempts.some((attempt) =>
    attempt.questionIds.some((id) => {
      const question = questionLookup.get(id);
      const answer = attempt.answers[id];
      return question !== undefined && hasValidAnswer(question, answer) && !matchesAnswer(question, answer);
    })
  ), [allBranchAttempts, questionLookup]);
  const attemptsSummary = useMemo(() => {
    let attempted = 0;
    let correct = 0;
    let totalMs = 0;
    const topicMap = new Map<string, { total: number; correct: number; errors: number; ms: number }>();
    for (const attempt of allBranchAttempts) {
      for (const id of attempt.questionIds) {
        const question = questionLookup.get(id);
        if (!question) continue;
        const answer = attempt.answers[id];
        if (answer === undefined || answer === "") continue;
        totalMs += attempt.times[id] ?? 0;
        attempted++;
        const isCorrect = matchesAnswer(question, answer);
        if (isCorrect) correct++;
        const key = `${question.topic} · ${question.subtopic}`;
        const item = topicMap.get(key) ?? { total: 0, correct: 0, errors: 0, ms: 0 };
        item.total++;
        item.correct += isCorrect ? 1 : 0;
        item.errors += isCorrect ? 0 : 1;
        item.ms += attempt.times[id] ?? 0;
        topicMap.set(key, item);
      }
    }
    const weakTopics = [...topicMap.entries()]
      .filter(([, value]) => value.correct / value.total < 0.6 || value.ms / value.total > 120000)
      .sort((a, b) => a[1].correct / a[1].total - b[1].correct / b[1].total)
      .slice(0, 3);
    return { attempted, correct, totalMs, topicMap, weakTopics };
  }, [allBranchAttempts, questionLookup]);

  const copyPromptNow = async () => {
    try {
      await navigator.clipboard.writeText(coachPrompt);
      showToast("AI coach prompt copied to clipboard.");
    } catch (error) {
      console.error("Could not copy the coach prompt.", error);
      showToast("Clipboard access failed. Select and copy the prompt manually.");
    }
  };
  const copyPrompt = async () => {
    if (!isSignedIn) {
      setAuthIntent("export");
      setAuthMode("signIn");
      setAuthMessage("");
      setAuthOpen(true);
      return;
    }
    await copyPromptNow();
  };
  const importQuestions = () => {
    try {
      const imported = parseQuestionImport(importJson, new Set(questionBank.map((question) => question.id)));
      const nextCustomQuestions = [...customQuestions, ...imported];
      const saved = saveWorkspaceState({
        progress, theme: dark ? "dark" : "light", draft,
        customQuestions: nextCustomQuestions, seenQuestionIds
      }, storageKey);
      if (!saved) throw new Error("Could not save the imported questions. Free up browser storage and try again.");
      setCustomQuestions(nextCustomQuestions);
      setImportJson("");
      setImportError("");
      setImportOpen(false);
      showToast(`Imported ${imported.length} question${imported.length === 1 ? "" : "s"} into your local bank.`);
    } catch (error) {
      setImportError(error instanceof Error ? error.message : "Could not import these questions.");
    }
  };
  const copyQuestionGeneratorPrompt = async () => {
    try {
      await navigator.clipboard.writeText(buildQuestionGeneratorPrompt(branch, subject, topic, subtopic));
      showToast("AI question-generator prompt copied.");
    } catch (error) {
      console.error("Could not copy the question-generator prompt.", error);
      showToast("Clipboard access failed. Select and copy the prompt manually.");
    }
  };
  const runAuthIntent = (intent: "practice" | "retry" | "coach" | "export" | "ai" | null) => {
    if (intent === "practice") startChosenMode();
    if (intent === "retry") startChosenMode(true);
    if (intent === "coach") setPromptOpen(true);
    if (intent === "export") void copyPromptNow();
    if (intent === "ai") setScreen("ai");
  };
  const requestAuthIntent = (intent: "practice" | "coach") => {
    if (isSignedIn) {
      runAuthIntent(intent);
      return;
    }
    setAuthIntent(intent);
    setAuthMode("signIn");
    setAuthMessage("");
    setAuthOpen(true);
  };
  const requestStartPractice = () => requestAuthIntent("practice");
  const requestRetryPractice = () => {
    if (isSignedIn) {
      startChosenMode(true);
      return;
    }
    setAuthIntent("retry");
    setAuthMode("signIn");
    setAuthMessage("");
    setAuthOpen(true);
  };
  const requestOpenPrompt = () => requestAuthIntent("coach");
  const openAiTutor = () => {
    if (isSignedIn) {
      setScreen("ai");
      return;
    }
    setAuthIntent("ai");
    setAuthMode("signIn");
    setAuthMessage("");
    setAuthOpen(true);
  };
  const openSignIn = () => {
    setAuthIntent(null);
    setAuthMode("signIn");
    setAuthMessage("");
    setAuthOpen(true);
  };

  const startNewTest = () => {
    setScreen("home");
    setLastAttempt(null);
  };
  const requestExitPractice = () => {
    if (screen === "quiz") setExitConfirm(true);
    else startNewTest();
  };
  const confirmExitPractice = () => {
    setDraft(null);
    setPaletteOpen(false);
    setExitConfirm(false);
    setScreen("home");
  };
  const closeAuthDialog = () => {
    setAuthOpen(false);
    setAuthIntent(null);
    setPassword("");
    setAuthMessage("");
    setAuthNotice("");
  };
  const handleEmailSignIn = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAuthMessage("");
    setAuthNotice("");
    try {
      if (authMode === "signUp") {
        const result = await signUpWithEmail(email.trim(), password);
        if (result.needsEmailConfirmation) {
          setPassword("");
          setAuthNotice("Check your email to confirm your account, then sign in.");
          return;
        }
      } else {
        await signInWithEmail(email.trim(), password);
      }
      setPassword("");
      setAuthOpen(false);
      if (authIntent === "ai") {
        setPendingScreen("ai");
      } else {
        runAuthIntent(authIntent);
      }
      setAuthIntent(null);
      showToast(isSupabaseConfigured ? "Signed in. Syncing your account workspace." : "Your local profile is ready.");
    } catch (error) {
      const rawMessage = error instanceof Error ? error.message : "Could not complete email authentication.";
      const message = rawMessage === "Invalid login credentials"
        ? "Email or password is incorrect. Check the details or create a new account."
        : rawMessage.toLowerCase().includes("email not confirmed")
          ? "Your email is not confirmed yet. Open the confirmation email from Supabase, then sign in."
          : rawMessage;
      setAuthMessage(message);
    }
  };
  const handleGoogleSignIn = async () => {
    setAuthMessage("");
    try {
      await signInWithGoogle();
      setAuthOpen(false);
    } catch (error) {
      setAuthMessage(error instanceof Error ? error.message : "Google sign-in is unavailable.");
    }
  };
  const handleContinueAsGuest = () => {
    setAuthMessage("");
    try {
      continueAsGuest();
      setPassword("");
      setAuthOpen(false);
      if (authIntent !== "ai") runAuthIntent(authIntent);
      setAuthIntent(null);
      if (!authIntent) showToast("Continuing as a guest.");
    } catch (error) {
      setAuthMessage(error instanceof Error ? error.message : "Could not create a guest profile.");
    }
  };
  const handleSignOut = async () => {
    try {
      await signOut();
      setAccountMenuOpen(false);
      showToast("Signed out. Your progress remains saved on this device.");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Could not sign out.");
    }
  };
  const handleExportProgress = () => {
    try {
      const exportDraft = screen === "quiz" && draft ? checkpointDraft(draft, Date.now()) : draft;
      const json = exportWorkspaceJSON({
        progress, theme: dark ? "dark" : "light", draft: exportDraft,
        customQuestions, seenQuestionIds
      });
      const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `gatewise-progress-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setAccountMenuOpen(false);
      showToast("Progress exported as JSON.");
    } catch (error) {
      console.error("Could not export GATEwise progress.", error);
      showToast("Could not export progress. Please try again.");
    }
  };

  return (
    <div className={`app-shell ${screen === "ai" ? "ai-screen" : ""}`} data-theme={dark ? "dark" : "light"}>
      <header className="topbar">
        <button className="brand" onClick={requestExitPractice} aria-label="Go to dashboard">
          <span className="brand-icon"><GraduationCap size={20} /></span>
          <span>GATE<span className="brand-accent">wise</span></span>
        </button>
        <div className="topbar-right">
          <label className={`branch-select-label ${screen === "quiz" ? "is-locked" : ""}`} title={screen === "quiz" ? "Exit practice to switch branches" : undefined}>
            <span className="sr-only">Select engineering branch</span>
            <select value={branch} disabled={screen === "quiz"} onChange={(event) => setBranch(event.target.value as Branch)}>
              {BRANCHES.map((item) => <option value={item.code} key={item.code}>{item.code} · {item.label}</option>)}
            </select>
            {screen === "quiz" && <LockKeyhole size={13} className="branch-lock" aria-hidden="true" />}
            <ChevronDown size={14} />
          </label>
          <button className="icon-button" onClick={toggleTheme} title="Toggle theme" aria-label="Toggle theme">
            {dark ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <div className="account-control" ref={accountControlRef}>
            {isSignedIn && user ? (
              <button
                className="avatar"
                onClick={() => setAccountMenuOpen((open) => !open)}
                aria-label={`Open account menu for ${user.name}`}
                aria-expanded={accountMenuOpen}
              >
                {initialsFor(user.name)}
              </button>
            ) : (
              <button className="signin-pill" onClick={openSignIn}>
                <LogIn size={14} /><span>Sign in</span>
              </button>
            )}
            {isSignedIn && user && accountMenuOpen && (
              <div className="account-menu">
                <div className="account-menu-heading">
                  <span className="account-menu-avatar">{initialsFor(user.name)}</span>
                  <span><strong>{user.name}</strong><small>{user.email ?? "Guest profile"}</small></span>
                </div>
                <div className="account-menu-branch"><GraduationCap size={14} />{branch} · {BRANCHES.find((item) => item.code === branch)?.label}</div>
                <button className="account-menu-action" onClick={handleExportProgress}><Download size={15} />Export progress (JSON)</button>
                <button className="account-menu-action is-danger" onClick={handleSignOut}><LogOut size={15} />Sign out</button>
              </div>
            )}
          </div>
        </div>
      </header>

      {!authLoading && !isSignedIn && !guestBannerDismissed && (
        <aside className="guest-mode-banner" aria-label="Guest mode">
          <div className="guest-banner-copy">
            <Zap size={15} aria-hidden="true" />
            <span>Guest mode · Sign in to save your score trend, focus areas, and AI coach prompts.</span>
          </div>
          <button className="guest-banner-link" onClick={openSignIn}>Sign in <ArrowRight size={14} /></button>
          <button className="guest-banner-dismiss" onClick={() => setGuestBannerDismissed(true)} aria-label="Dismiss guest mode message"><X size={15} /></button>
        </aside>
      )}

      <main className={`main-content ${screen === "home" ? "dashboard-main" : ""} ${screen === "ai" ? "ai-main" : ""}`}>
        {screen === "home" && (
          <Dashboard
            branch={branch}
            attempts={allBranchAttempts}
            summary={attemptsSummary}
            mode={mode}
            setMode={setMode}
            difficulty={difficulty}
            setDifficulty={setDifficulty}
            subject={subject}
            setSubject={(value) => { setSubject(value); setTopic(""); setSubtopic(""); }}
            subjects={subjects}
            topic={topic}
            setTopic={(value) => { setTopic(value); setSubtopic(""); }}
            topics={topics}
            subtopic={subtopic}
            setSubtopic={setSubtopic}
            subtopics={subtopics}
            drill={drill}
            setDrill={setDrill}
            year={year}
            setYear={setYear}
            start={requestStartPractice}
            retry={requestRetryPractice}
            canRetryMissed={canRetryMissed}
            openImport={() => { setImportError(""); setImportOpen(true); }}
            questionCount={questionBank.length}
            importedCount={customQuestions.length}
            openPrompt={requestOpenPrompt}
            openAiTutor={openAiTutor}
            prompt={coachPrompt}
            copyPrompt={copyPrompt}
          />
        )}
        {screen === "quiz" && draft && currentQuestion && (
          <QuizScreen
            draft={draft}
            question={currentQuestion}
            elapsed={currentElapsed}
            sessionElapsed={sessionElapsed}
            paletteOpen={paletteOpen}
            setPaletteOpen={setPaletteOpen}
            onRequestExit={requestExitPractice}
            moveTo={moveTo}
            selectAnswer={selectAnswer}
            clearAnswer={clearAnswer}
            toggleReview={toggleReview}
            submit={requestSubmit}
          />
        )}
        {screen === "results" && lastAttempt && (
          <ResultsScreen
            attempt={lastAttempt}
            questions={attemptQuestions}
            filter={reviewFilter}
            setFilter={setReviewFilter}
            back={startNewTest}
            openPrompt={requestOpenPrompt}
          />
        )}
        {screen === "ai" && (
          <AiTutor
            signedIn={Boolean(isSignedIn)}
            userId={user?.isRemote ? user.id : user?.id ?? null}
            onSignIn={openSignIn}
            onBack={startNewTest}
            branch={branch}
          />
        )}
        {screen !== "quiz" && screen !== "ai" && (
          <PushpinTearFooter
            brand="GATEwise"
            name="MDC and GATEwise"
            logoAction={startNewTest}
            status={{ label: `${branch} · GATE ${TARGET_EXAM_YEAR} study workspace` }}
            columns={[
              {
                title: "Study",
                links: [
                  { label: "Start practice", onClick: requestStartPractice },
                  { label: "PYQ papers", onClick: () => { setMode("pyq"); startNewTest(); } }
                ]
              },
              {
                title: "Workspace",
                links: [
                  { label: "Dashboard", onClick: startNewTest },
                  ...(isSignedIn ? [{ label: "Export progress", onClick: handleExportProgress }] : [])
                ]
              }
            ]}
            sheet="var(--footer-sheet)"
            paper="var(--bg-elevated)"
            sheetInk="var(--footer-sheet-ink)"
            paperInk="var(--text)"
            timeLabel="LOCAL"
            copyright={`© ${new Date().getFullYear()} GATEwise`}
            credit="A study workspace by MDC"
            handle={{ label: "My Portfolio", href: "https://portfolio-mdc-a6b7.vercel.app" }}
          />
        )}
      </main>
      {authOpen && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeAuthDialog(); }}>
          <section className="auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title">
            <div className="modal-heading">
              <div><span className="eyebrow">YOUR GATEWISE ACCOUNT</span><h2 id="auth-title">Save your GATE edge</h2></div>
              <button className="icon-button" onClick={closeAuthDialog} aria-label="Close sign-in dialog"><X size={18} /></button>
            </div>
            <p className="auth-intro">
              {authIntent === "ai"
                ? "Sign in to use MDC YUKTI. The tutor requires a secure account and cannot access progress in Guest mode."
                : isSupabaseConfigured
                  ? "Create a free account to keep your preparation in sync."
                  : "Create a local profile to personalize this device."}
            </p>
            <div className="auth-benefits">
              <p>With an account, you can:</p>
              <ul>
                <li><Check size={14} />Track your score trend across tests</li>
                <li><Check size={14} />Spot topics that need more focus</li>
                <li><Check size={14} />Get personalized AI coach prompts</li>
              </ul>
            </div>
            <button className="auth-google-button" onClick={handleGoogleSignIn}>
              <span className="google-mark" aria-hidden="true">G</span>Continue with Google
            </button>
            <div className="auth-divider"><span>or continue with email</span></div>
            <form className="auth-form" onSubmit={handleEmailSignIn}>
              <label>Email address
                <span className="auth-input-wrap"><Mail size={15} /><input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" required /></span>
              </label>
              <label>Password
                <input className="auth-password" type="password" autoComplete={authMode === "signUp" ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter a password" required />
              </label>
              {authNotice && <p className="privacy-note" role="status">{authNotice}</p>}
              {authMessage && <p className="auth-error" role="alert">{authMessage}</p>}
              <button className="button button-primary auth-submit" type="submit">{authMode === "signUp" ? "Create account" : "Sign in with email"}</button>
            </form>
            <button className="auth-guest-button" onClick={() => { setAuthMode((mode) => mode === "signUp" ? "signIn" : "signUp"); setAuthMessage(""); setAuthNotice(""); }}>
              {authMode === "signUp" ? "Already have an account? Sign in" : "New to GATEwise? Create an account"}
            </button>
            {authIntent !== "ai" && (
              <button className="auth-guest-button" onClick={handleContinueAsGuest}>Continue as Guest</button>
            )}
            <p className="auth-local-note">
              {isSupabaseConfigured
                ? "Credentials are handled by Supabase Auth; GATEwise never stores your password."
                : "Local profile only — no server authentication. Your password is never saved."}
            </p>
          </section>
        </div>
      )}
      {importOpen && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setImportOpen(false); }}>
          <section className="question-import-modal" role="dialog" aria-modal="true" aria-labelledby="question-import-title">
            <div className="modal-heading">
              <div><span className="eyebrow">GROW YOUR LOCAL BANK</span><h2 id="question-import-title">Import questions (JSON)</h2></div>
              <button className="icon-button" onClick={() => setImportOpen(false)} aria-label="Close question importer"><X size={18} /></button>
            </div>
            <p className="muted">Paste an array of questions or an object with a <code>questions</code> array. Imported questions are validated and saved on this device.</p>
            <button className="button button-secondary generator-prompt-button" onClick={copyQuestionGeneratorPrompt}><Copy size={15} /> Copy AI Generator Prompt</button>
            <label className="import-json-label" htmlFor="question-json-input">Question JSON</label>
            <textarea
              id="question-json-input"
              className="import-json-textarea"
              value={importJson}
              onChange={(event) => { setImportJson(event.target.value); setImportError(""); }}
              placeholder={'{\n  "questions": [\n    { "id": "unique-id", "branch": "EE", ... }\n  ]\n}'}
              maxLength={2_000_000}
              spellCheck={false}
            />
            {importError && <p className="import-error" role="alert">{importError}</p>}
            <div className="import-modal-actions">
              <span className="privacy-note">No question text is sent to a server.</span>
              <div>
                <button className="button button-outline" onClick={() => setImportOpen(false)}>Cancel</button>
                <button className="button button-primary" onClick={importQuestions} disabled={!importJson.trim()}><Upload size={15} /> Import questions</button>
              </div>
            </div>
          </section>
        </div>
      )}
      {promptOpen && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setPromptOpen(false); }}>
          <section className="prompt-modal" role="dialog" aria-modal="true" aria-labelledby="prompt-title">
            <div className="modal-heading">
              <div><span className="eyebrow">PERSONALIZED COACHING</span><h2 id="prompt-title">Export AI Coach Prompt</h2></div>
              <button className="icon-button" onClick={() => setPromptOpen(false)} aria-label="Close dialog"><X size={18} /></button>
            </div>
            <p className="muted">Your progress is summarized from this browser’s saved attempts. Copy it into your preferred AI assistant.</p>
            <textarea className="prompt-textarea" readOnly value={coachPrompt} aria-label="Generated AI coaching prompt" />
            <div className="modal-actions"><span className="privacy-note">Stored locally · No account required</span><button className="button button-primary" onClick={copyPrompt}><Copy size={16} /> Copy prompt</button></div>
          </section>
        </div>
      )}
      {exitConfirm && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setExitConfirm(false); }}>
          <section className="exit-modal" role="dialog" aria-modal="true" aria-labelledby="exit-title">
            <span className="exit-modal-icon"><ArrowLeft size={19} /></span>
            <h2 id="exit-title">Leave this practice session?</h2>
            <p>Your current answers and timing from this unfinished session won’t be added to your progress.</p>
            <div className="exit-modal-actions">
              <button className="button button-outline" onClick={() => setExitConfirm(false)}>Stay in practice</button>
              <button className="button button-danger" onClick={confirmExitPractice}>Exit session</button>
            </div>
          </section>
        </div>
      )}
      {submitConfirm && draft && (
        <div className="modal-backdrop">
          <section className="exit-modal submit-modal" role="dialog" aria-modal="true" aria-labelledby="submit-title">
            <div className="modal-heading">
              <div><span className="eyebrow">SESSION CHECK</span><h2 id="submit-title">Submit this test?</h2></div>
              <button className="icon-button" onClick={() => setSubmitConfirm(false)} aria-label="Return to test"><X size={18} /></button>
            </div>
            <p>Review your question status before finalizing your results.</p>
            <div className="submit-breakdown">
              {([
                ["answered", "Answered"],
                ["answered-review", "Answered & marked for review"],
                ["review", "Marked for review"],
                ["skipped", "Skipped"],
                ["unvisited", "Not visited"]
              ] as [QuestionStatus, string][]).map(([status, label]) => (
                <div className={`submit-breakdown-item ${status}`} key={status}>
                  <span>{label}</span><strong>{getQuestionStatusCounts(draft)[status]}</strong>
                </div>
              ))}
            </div>
            <div className="exit-modal-actions">
              <button className="button button-outline" onClick={() => setSubmitConfirm(false)}>Return to test</button>
              <button className="button button-primary" onClick={confirmSubmit}>Confirm &amp; submit</button>
            </div>
          </section>
        </div>
      )}
      {toast && <div className="toast"><CheckCircle2 size={17} />{toast}</div>}
      {screen !== "ai" && (
        <button
          className="mdc-ai-float"
          type="button"
          onClick={openAiTutor}
          aria-label="Open MDC YUKTI"
        >
          <span className="mdc-ai-float-reveal">
            <YuktiAgentMark className="mdc-ai-float-logo" />
            <span className="mdc-ai-float-name">
              <small>MDC</small>
              <strong>YUKTI</strong>
            </span>
          </span>
        </button>
      )}
    </div>
  );
}

interface DashboardProps {
  branch: Branch;
  attempts: Attempt[];
  summary: { attempted: number; correct: number; totalMs: number; weakTopics: [string, { total: number; correct: number; errors: number; ms: number }][] };
  mode: "difficulty" | "topic" | "pyq";
  setMode: (mode: "difficulty" | "topic" | "pyq") => void;
  difficulty: Difficulty;
  setDifficulty: (value: Difficulty) => void;
  subject: string;
  setSubject: (value: string) => void;
  subjects: string[];
  topic: string;
  setTopic: (value: string) => void;
  topics: string[];
  subtopic: string;
  setSubtopic: (value: string) => void;
  subtopics: string[];
  drill: boolean;
  setDrill: (value: boolean) => void;
  year: string;
  setYear: (value: string) => void;
  start: () => void;
  retry: () => void;
  canRetryMissed: boolean;
  openImport: () => void;
  questionCount: number;
  importedCount: number;
  openPrompt: () => void;
  openAiTutor: () => void;
  prompt: string;
  copyPrompt: () => void;
}

function Dashboard(props: DashboardProps) {
  const prefersReducedMotion = usePrefersReducedMotion();
  const accuracy = props.summary.attempted ? props.summary.correct / props.summary.attempted : 0;
  const average = props.summary.attempted ? props.summary.totalMs / props.summary.attempted : 0;
  const latest = [...props.attempts].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5).reverse();
  const trend = latest.map((attempt, index) => ({ name: `Test ${index + 1}`, score: Number(attempt.score.toFixed(2)), max: attempt.maxScore }));
  const recentTopics = props.summary.weakTopics.map(([name, value]) => ({ name: name.split(" · ")[0], accuracy: Math.round(value.correct / value.total * 100) }));
  const activeModeIndex = { difficulty: 0, topic: 1, pyq: 2 }[props.mode];
  return (
    <div className="dashboard-page">
      <section className="welcome-row scroll-reveal">
        <div>
          <div className="eyebrow">{props.branch} · GATE {TARGET_EXAM_YEAR}</div>
          <h1>Build your GATE edge.</h1>
          <p>Question practice for your next attempt.</p>
        </div>
        <div className="welcome-actions">
          <button className="button button-quiet" onClick={props.openPrompt}><Zap size={16} /> Export AI coach prompt</button>
          <button className="button button-outline mdc-yukti-entry" onClick={props.openAiTutor}>
            <YuktiAgentMark className="mdc-ai-entry-mark" /> MDC YUKTI
          </button>
        </div>
      </section>
      <section className="stats-grid panel">
        <StatCard icon={<ListChecks size={17} />} label="Questions attempted" value={<CountUp value={props.summary.attempted} format={(value) => Math.round(value).toLocaleString()} />} detail={props.summary.attempted ? `${props.attempts.length} test${props.attempts.length === 1 ? "" : "s"} completed` : "Complete your first set"} />
        <StatCard icon={<Target size={17} />} label="Overall accuracy" value={<CountUp value={accuracy * 100} format={(value) => `${Math.round(value)}%`} />} detail={props.summary.attempted ? `${props.summary.correct} correct answers` : "Answer a few questions"} accent="green" />
        <StatCard icon={<Gauge size={17} />} label="Avg. time / question" value={props.summary.attempted ? <CountUp value={average / 1000} format={(value) => `${Math.round(value)}s`} /> : "—"} detail={props.summary.attempted ? "Across answered questions" : "Try one timed question"} accent="blue" />
        <StatCard icon={<Activity size={17} />} label="Topics to revisit" value={<CountUp value={props.summary.weakTopics.length} format={(value) => String(Math.round(value))} />} detail={props.summary.weakTopics.length ? "Based on accuracy and speed" : "Complete a set to find focus areas"} accent="amber" />
      </section>
      <section className="panel practice-panel scroll-reveal">
          <div className="section-heading practice-heading">
            <div><h2>Start a practice session</h2></div>
            <div className="practice-heading-actions">
              <span className="bank-count">{props.questionCount.toLocaleString()} questions · {props.importedCount} imported</span>
              <button className="button button-quiet import-open-button" onClick={props.openImport}><Upload size={14} /> Import Questions (JSON)</button>
              <span className="branch-chip">{props.branch} · GATE {TARGET_EXAM_YEAR}</span>
            </div>
          </div>
          <div className="mode-tabs" role="tablist" aria-label="Practice mode">
            <span className="mode-tab-indicator" aria-hidden="true" style={{ transform: `translateX(${activeModeIndex * 100}%)` }} />
            <button role="tab" aria-selected={props.mode === "difficulty"} className={props.mode === "difficulty" ? "mode-tab active" : "mode-tab"} onClick={() => props.setMode("difficulty")}><Gauge size={16} /> Difficulty</button>
            <button role="tab" aria-selected={props.mode === "topic"} className={props.mode === "topic" ? "mode-tab active" : "mode-tab"} onClick={() => props.setMode("topic")}><BookOpen size={16} /> By topic</button>
            <button role="tab" aria-selected={props.mode === "pyq"} className={props.mode === "pyq" ? "mode-tab active" : "mode-tab"} onClick={() => props.setMode("pyq")}><Trophy size={16} /> PYQ papers</button>
          </div>
          {props.mode === "difficulty" && (
            <div className="mode-content">
              <p className="field-label">Choose challenge level</p>
              <div className="difficulty-options">
                {(["Easy", "Medium", "Hard"] as Difficulty[]).map((level) => (
                  <button key={level} className={`difficulty-card ${props.difficulty === level ? "selected" : ""} ${level.toLowerCase()}`} onClick={() => props.setDifficulty(level)}>
                    <span className="difficulty-dot" /><strong>{level}</strong>
                    <small>{level === "Easy" ? "Build your foundation" : level === "Medium" ? "Standard GATE level" : "Top-ranker challenge"}</small>
                  </button>
                ))}
              </div>
            </div>
          )}
          {props.mode === "topic" && (
            <div className="mode-content">
              <div className="select-grid">
                <SelectField label="Subject" value={props.subject} options={props.subjects} onChange={props.setSubject} />
                <SelectField label="Topic" value={props.topic} options={props.topics} onChange={props.setTopic} placeholder="Choose a topic" />
                <SelectField label="Sub-topic" value={props.subtopic} options={props.subtopics} onChange={props.setSubtopic} placeholder="All sub-topics" />
              </div>
              <div className="practice-choice">
                <button className={`choice-card ${!props.drill ? "selected" : ""}`} onClick={() => props.setDrill(false)}>
                  <span className="choice-icon"><BookOpen size={17} /></span><span><strong>Full topic mix</strong><small>Explore all questions in this topic</small></span><span className="choice-radio" />
                </button>
                <button className={`choice-card ${props.drill ? "selected" : ""}`} onClick={() => props.setDrill(true)}>
                  <span className="choice-icon"><Zap size={17} /></span><span><strong>Quick sub-topic drill</strong><small>Focused set of up to 3 questions</small></span><span className="choice-radio" />
                </button>
              </div>
            </div>
          )}
          {props.mode === "pyq" && (
            <div className="mode-content pyq-content">
              <div className="pyq-icon"><Trophy size={22} /></div>
              <div className="pyq-copy"><h3>Previous Year Questions</h3><p>Practice authentic PYQ-style questions from your selected branch.</p></div>
              <SelectField label="Paper year" value={props.year} options={["All years", "2024", "2025", "2026"]} onChange={props.setYear} />
            </div>
          )}
          <div className="practice-footer">
            <span><CircleHelp size={15} /> No section limit · Timed per question</span>
            <div className="practice-actions">
              {props.canRetryMissed && <button className="button button-outline" onClick={props.retry}><RotateCcw size={14} /> Retry missed</button>}
              <button className="button button-primary" onClick={props.start}>Start practice <ArrowRight size={16} /></button>
            </div>
          </div>
      </section>
      <section className="panel trend-panel scroll-reveal">
            <div className="section-heading compact"><div><span className="eyebrow">CONSISTENCY</span><h2>Recent score trend</h2></div><Activity size={17} className="muted-icon" /></div>
            {trend.length ? (
              <div className="chart-container small-chart"><ResponsiveContainer width="100%" height="100%"><BarChart data={trend} margin={{ top: 8, right: 4, left: -24, bottom: 0 }}><CartesianGrid strokeDasharray="3 4" vertical={false} stroke="var(--line)" /><XAxis dataKey="name" tick={{ fill: "var(--muted)", fontSize: 10 }} axisLine={false} tickLine={false} /><YAxis tick={{ fill: "var(--muted)", fontSize: 10 }} axisLine={false} tickLine={false} /><Tooltip contentStyle={{ background: "var(--panel-raised)", border: "1px solid var(--line)", borderRadius: 10, color: "var(--text)" }} /><Bar dataKey="score" maxBarSize={64} isAnimationActive={!prefersReducedMotion} animationDuration={650} animationEasing="ease-out" fill="var(--green)" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div>
            ) : <EmptyState text="Your score trend will appear after your first session." />}
      </section>
      <section className="panel weak-panel scroll-reveal">
            <div className="section-heading compact"><div><span className="eyebrow">SMART REVISION</span><h2>Focus areas</h2></div><Target size={17} className="muted-icon" /></div>
            {recentTopics.length ? (
              <div className="focus-list">{props.summary.weakTopics.map(([name, value]) => {
                const pct = Math.round(value.correct / value.total * 100);
                return <div className="focus-item" key={name}><span className="focus-marker" /><div className="focus-copy"><strong>{name}</strong><small>{value.errors} error{value.errors === 1 ? "" : "s"} · {Math.round(value.ms / value.total / 1000)}s avg</small></div><span className={`accuracy-tag ${pct < 60 ? "red" : "amber"}`}>{pct}%</span></div>;
              })}</div>
            ) : <EmptyState text="Keep practicing to reveal the topics that need a little more focus." />}
      </section>
      <section className="panel coach-banner scroll-reveal">
        <YuktiAgentMark className="mdc-ai-coach-logo" />
        <div className="coach-copy"><h2>Study with MDC YUKTI.</h2><p>Ask about a concept or turn your results into a revision plan.</p></div>
        <button className="button button-secondary" onClick={props.openAiTutor}>Open MDC YUKTI</button>
      </section>
    </div>
  );
}

function StatCard({ icon, label, value, detail, accent = "indigo" }: { icon: ReactNode; label: string; value: ReactNode; detail: string; accent?: string }) {
  return <div className="stat-card scroll-reveal"><div className={`stat-icon ${accent}`}>{icon}</div><span className="stat-label">{label}</span><strong className="stat-value">{value}</strong><small>{detail}</small></div>;
}

function CountUp({ value, format }: { value: number; format: (value: number) => string }) {
  const [displayValue, setDisplayValue] = useState(0);
  const prefersReducedMotion = usePrefersReducedMotion();

  useEffect(() => {
    if (prefersReducedMotion) {
      setDisplayValue(value);
      return;
    }

    let frame = 0;
    let startTime = 0;
    const animate = (now: number) => {
      if (!startTime) startTime = now;
      const progress = Math.min((now - startTime) / 700, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplayValue(value * eased);
      if (progress < 1) frame = requestAnimationFrame(animate);
    };

    frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  }, [prefersReducedMotion, value]);

  return <>{format(displayValue)}</>;
}

function SelectField({ label, value, options, onChange, placeholder }: { label: string; value: string; options: string[]; onChange: (value: string) => void; placeholder?: string }) {
  return <label className="select-field"><span>{label}</span><select value={value} onChange={(event) => onChange(event.target.value)}><option value="">{placeholder ?? `Choose ${label.toLowerCase()}`}</option>{options.map((option) => <option key={option} value={option}>{option}</option>)}</select><ChevronDown size={14} /></label>;
}

function EmptyState({ text }: { text: string }) {
  return <div className="empty-state"><span className="empty-icon"><Activity size={16} /></span><p>{text}</p></div>;
}

interface QuizProps {
  draft: QuizDraft;
  question: Question;
  elapsed: number;
  sessionElapsed: number;
  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;
  onRequestExit: () => void;
  moveTo: (index: number) => void;
  selectAnswer: (value: string) => void;
  clearAnswer: () => void;
  toggleReview: () => void;
  submit: () => void;
}

function QuizScreen(props: QuizProps) {
  const { draft, question } = props;
  const [natLimitExceededFor, setNatLimitExceededFor] = useState<string | null>(null);
  const answer = draft.answers[question.id];
  const selected = Array.isArray(answer) ? answer : answer ? [answer] : [];
  const statusCount = getQuestionStatusCounts(draft);
  const natValue = Array.isArray(answer) ? answer[0] ?? "" : answer ?? "";
  const natLimitExceeded = natLimitExceededFor === question.id;
  const natInvalid = question.type === "NAT" && (
    natLimitExceeded || (natValue.trim() !== "" && (
      natValue.length > MAX_NAT_LENGTH || !NAT_NUMBER_PATTERN.test(natValue.trim())
    ))
  );
  return (
    <div className="quiz-page scroll-reveal">
      <div className="quiz-heading">
        <div><button className="back-link" onClick={() => props.onRequestExit()}><ArrowLeft size={15} /> Exit practice</button><h1>{draft.mode}</h1></div>
        <div className="session-timer"><span className="timer-pulse" /><span>SESSION</span><strong>{formatTime(props.sessionElapsed)}</strong></div>
      </div>
      <div className="quiz-meta-line"><span>{draft.questions.length} questions</span><span className="meta-separator" /><span>{question.branch} · {question.subject}</span><span className="meta-separator" /><span>Autosaved for this session</span></div>
      <div className="quiz-layout">
        <section key={question.id} className="panel question-panel question-transition">
          <div className="question-topline">
            <div className="question-number">QUESTION <strong>{String(draft.index + 1).padStart(2, "0")}</strong><span> / {String(draft.questions.length).padStart(2, "0")}</span></div>
            <div className="question-actions-top"><span className="question-timer"><Timer size={14} /> {formatTime(props.elapsed)}</span><button className={`review-toggle ${draft.marked.includes(question.id) ? "marked" : ""}`} onClick={props.toggleReview}><Flag size={14} /> {draft.marked.includes(question.id) ? "Marked" : "Mark for review"}</button></div>
          </div>
          <div className="question-badges">
            <span className="badge badge-type">{question.type}</span>
            <span className={`badge badge-${question.difficulty.toLowerCase()}`}>{question.difficulty}</span>
            <span className="badge badge-neutral">{question.marks} mark{question.marks > 1 ? "s" : ""}</span>
            {question.isPYQ && <span className="badge badge-pyq">{question.year} PYQ</span>}
            <span className="badge badge-neutral">{question.subtopic}</span>
          </div>
          <div className="question-prompt">{renderInlineMath(question.prompt)}</div>
          {question.type === "NAT" ? (
            <>
              <label className="nat-answer"><span>Your numerical answer</span><input type="text" inputMode="decimal" value={natValue} onChange={(event) => {
                if (event.currentTarget.value.length > MAX_NAT_LENGTH) {
                  setNatLimitExceededFor(question.id);
                  return;
                }
                setNatLimitExceededFor(null);
                props.selectAnswer(event.currentTarget.value);
              }} onPaste={(event) => {
                const field = event.currentTarget;
                const selectionLength = (field.selectionEnd ?? natValue.length) - (field.selectionStart ?? natValue.length);
                const pastedText = event.clipboardData.getData("text");
                if (natValue.length - selectionLength + pastedText.length > MAX_NAT_LENGTH) {
                  event.preventDefault();
                  setNatLimitExceededFor(question.id);
                }
              }} placeholder="Enter your answer" aria-invalid={natInvalid} aria-describedby={natInvalid ? "nat-answer-error" : undefined} /></label>
              {natInvalid && <p className="nat-validation" id="nat-answer-error" role="status">Enter a valid number (up to 15 characters).</p>}
            </>
          ) : (
            <div className="options-list" role="group" aria-label="Answer options">
              {question.options?.map((option, index) => {
                const isSelected = selected.includes(option);
                return <button key={option} className={`answer-option ${isSelected ? "chosen" : ""}`} onClick={() => props.selectAnswer(option)}>
                  <span className={`option-key ${question.type === "MSQ" ? "checkbox-key" : ""}`}>{question.type === "MSQ" && isSelected ? <Check size={14} /> : String.fromCharCode(65 + index)}</span><span>{option}</span>{isSelected && <Check size={17} className="option-check" />}
                </button>;
              })}
            </div>
          )}
          {question.type === "MSQ" && <p className="hint-text">Select all correct options.</p>}
          <div className="question-footer">
            <button className="button button-quiet" onClick={props.clearAnswer}><RotateCcw size={15} /> Clear response</button>
            <div className="footer-nav">
              <button className="button button-outline" disabled={draft.index === 0} onClick={() => props.moveTo(draft.index - 1)}><ArrowLeft size={15} /> Previous</button>
              {draft.index === draft.questions.length - 1
                ? <button className="button button-primary" onClick={props.submit}>Submit test <Check size={16} /></button>
                : <button className="button button-primary" onClick={() => props.moveTo(draft.index + 1)}>Save & next <ArrowRight size={16} /></button>}
            </div>
          </div>
        </section>
        <aside className={`panel question-palette ${props.paletteOpen ? "palette-open" : ""}`}>
          <div className="palette-heading"><div><span className="eyebrow">TEST NAVIGATION</span><h2>Question palette</h2></div><button className="icon-button palette-close" onClick={() => props.setPaletteOpen(false)} aria-label="Close question palette"><X size={17} /></button></div>
          <div className="palette-legend">
            <span><i className="legend-dot answered-dot" /> Answered <b>{statusCount.answered}</b></span>
            <span><i className="legend-dot answered-review-dot" /> Answered &amp; marked <b>{statusCount["answered-review"]}</b></span>
            <span><i className="legend-dot review-dot" /> Marked for review <b>{statusCount.review}</b></span>
            <span><i className="legend-dot skipped-dot" /> Skipped <b>{statusCount.skipped}</b></span>
            <span><i className="legend-dot unvisited-dot" /> Not visited <b>{statusCount.unvisited}</b></span>
          </div>
          <div className="palette-grid">{draft.questions.map((item, index) => {
            const status = getQuestionStatus(draft, index);
            return <button key={item.id} aria-label={`Question ${index + 1}, ${QUESTION_STATUS_LABELS[status]}`} onClick={() => props.moveTo(index)} className={`palette-number ${status} ${index === draft.index ? "current" : ""}`}>{index + 1}</button>;
          })}</div>
          <div className="palette-tip"><Clock3 size={15} /><span>Time is tracked separately for each question.</span></div>
          <button className="button button-submit-wide" onClick={props.submit}>Submit test</button>
        </aside>
      </div>
      <button className="mobile-palette-toggle" onClick={() => props.setPaletteOpen(!props.paletteOpen)}><ListChecks size={17} /> Questions <span>{draft.index + 1}/{draft.questions.length}</span></button>
    </div>
  );
}

interface ResultsProps {
  attempt: Attempt;
  questions: Question[];
  filter: string;
  setFilter: (filter: string) => void;
  back: () => void;
  openPrompt: () => void;
}

function ResultsScreen(props: ResultsProps) {
  const prefersReducedMotion = usePrefersReducedMotion();
  const { attempt, questions } = props;
  const correctCount = questions.filter((question) => matchesAnswer(question, attempt.answers[question.id])).length;
  const answeredCount = questions.filter((question) => hasValidAnswer(question, attempt.answers[question.id])).length;
  const avgMs = answeredCount
    ? questions.reduce((sum, question) => sum + (hasValidAnswer(question, attempt.answers[question.id]) ? attempt.times[question.id] ?? 0 : 0), 0) / answeredCount
    : 0;
  const chartData = questions.map((question, index) => ({
    name: `Q${index + 1}`,
    "Time taken": Math.round((attempt.times[question.id] ?? 0) / 1000),
    "Ideal time": question.marks * 60
  }));
  const topicStats = new Map<string, { name: string; total: number; correct: number }>();
  questions.forEach((question) => {
    const name = `${question.topic} · ${question.subtopic}`;
    const row = topicStats.get(name) ?? { name, total: 0, correct: 0 };
    row.total++;
    row.correct += matchesAnswer(question, attempt.answers[question.id]) ? 1 : 0;
    topicStats.set(name, row);
  });
  const topicData = [...topicStats.values()]
    .map((value) => ({ name: value.name, accuracy: Math.round(value.correct / value.total * 100) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const visible = questions.map((question, index) => ({ question, index })).filter(({ question }) => {
    const answer = attempt.answers[question.id];
    const answered = hasValidAnswer(question, answer);
    const correct = matchesAnswer(question, answer);
    if (props.filter === "Correct") return answered && correct;
    if (props.filter === "Incorrect") return answered && !correct;
    if (props.filter === "Skipped") return !answered;
    if (props.filter === "Slowest (> 2 mins)") return (attempt.times[question.id] ?? 0) > 120000;
    return true;
  });
  return (
    <div className="results-page scroll-reveal">
      <div className="results-top"><button className="back-link" onClick={props.back}><ArrowLeft size={15} /> Dashboard</button><button className="button button-secondary" onClick={props.openPrompt}><Zap size={16} /> Export AI coach prompt</button></div>
      <div className="results-title"><span className="success-orbit"><Trophy size={22} /></span><div><span className="eyebrow">SESSION COMPLETE · {new Date(attempt.date).toLocaleDateString()}</span><h1>Results & review</h1><p>{attempt.mode} · {attempt.branch}</p></div></div>
      <section className="results-kpis">
        <div className="panel result-kpi score-kpi scroll-reveal"><span className="kpi-icon"><Trophy size={17} /></span><span>Final score</span><strong><CountUp value={attempt.score} format={(value) => value.toFixed(2)} /><small> / {attempt.maxScore}</small></strong><div className="score-progress"><span style={{ width: `${attempt.maxScore ? Math.max(0, Math.min(100, attempt.score / attempt.maxScore * 100)) : 0}%` }} /></div></div>
        <div className="panel result-kpi scroll-reveal"><span className="kpi-icon green"><Target size={17} /></span><span>Accuracy</span><strong><CountUp value={attempt.accuracy * 100} format={(value) => String(Math.round(value))} /><small>%</small></strong><small>{correctCount} of {answeredCount} answered correct</small></div>
        <div className="panel result-kpi scroll-reveal"><span className="kpi-icon blue"><Clock3 size={17} /></span><span>Total time</span><strong>{longTime(attempt.totalMs)}</strong><small>Across {questions.length} questions</small></div>
        <div className="panel result-kpi scroll-reveal"><span className="kpi-icon amber"><Gauge size={17} /></span><span>Avg. / answered</span><strong>{answeredCount ? `${Math.round(avgMs / 1000)}s` : "—"}</strong><small>Per attempted question</small></div>
      </section>
      <div className="analytics-grid">
        <section className="panel analytics-card scroll-reveal"><div className="section-heading compact"><div><span className="eyebrow">TIME MANAGEMENT</span><h2>Time taken vs. ideal</h2></div><span className="chart-unit">Seconds</span></div>
          <div className="chart-container large-chart"><ResponsiveContainer width="100%" height="100%"><BarChart data={chartData} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}><CartesianGrid strokeDasharray="3 4" vertical={false} stroke="var(--line)" /><XAxis dataKey="name" tick={{ fill: "var(--muted)", fontSize: 10 }} axisLine={false} tickLine={false} /><YAxis tick={{ fill: "var(--muted)", fontSize: 10 }} axisLine={false} tickLine={false} /><Tooltip contentStyle={{ backgroundColor: "var(--panel-raised)", border: "1px solid var(--line)", borderRadius: 10, color: "var(--text)" }} labelStyle={{ color: "var(--text)" }} itemStyle={{ color: "var(--text)" }} /><Legend wrapperStyle={{ fontSize: 11, color: "var(--text)" }} formatter={(value) => <span style={{ color: "var(--text)" }}>{value}</span>} /><Bar dataKey="Time taken" isAnimationActive={!prefersReducedMotion} animationDuration={700} animationEasing="ease-out" fill="var(--accent)" radius={[3, 3, 0, 0]} /><Bar dataKey="Ideal time" isAnimationActive={!prefersReducedMotion} animationDuration={700} animationEasing="ease-out" fill="var(--faint)" radius={[3, 3, 0, 0]} /></BarChart></ResponsiveContainer></div>
        </section>
        <section className="panel analytics-card scroll-reveal"><div className="section-heading compact"><div><span className="eyebrow">KNOWLEDGE CHECK</span><h2>Topic accuracy</h2></div><span className="chart-unit">Percent</span></div>
          {topicData.length ? <div className="chart-container large-chart" style={{ height: Math.max(220, topicData.length * 36) }}><ResponsiveContainer width="100%" height="100%"><BarChart data={topicData} layout="vertical" margin={{ top: 4, right: 20, left: 8, bottom: 0 }}><CartesianGrid strokeDasharray="3 4" horizontal={false} stroke="var(--line)" /><XAxis type="number" domain={[0, 100]} tick={{ fill: "var(--muted)", fontSize: 10 }} axisLine={false} tickLine={false} /><YAxis type="category" dataKey="name" width={155} interval={0} tick={{ fill: "var(--muted)", fontSize: 9 }} axisLine={false} tickLine={false} /><Tooltip contentStyle={{ backgroundColor: "var(--panel-raised)", border: "1px solid var(--line)", borderRadius: 10, color: "var(--text)" }} labelStyle={{ color: "var(--text)" }} itemStyle={{ color: "var(--text)" }} formatter={(value) => [`${value}%`, "Accuracy"]} /><Bar dataKey="accuracy" isAnimationActive={!prefersReducedMotion} animationDuration={700} animationEasing="ease-out" radius={[0, 4, 4, 0]}>{topicData.map((item) => <Cell key={item.name} fill={item.accuracy < 60 ? "var(--red)" : item.accuracy < 80 ? "var(--amber)" : "var(--green)"} />)}</Bar></BarChart></ResponsiveContainer></div> : <EmptyState text="Answer questions to see topic accuracy." />}
        </section>
      </div>
      <section className="panel review-panel scroll-reveal"><div className="review-heading"><div><span className="eyebrow">LEARN FROM EVERY QUESTION</span><h2>Question-by-question review</h2><p>{props.filter === "All" ? `${questions.length} questions · solutions and timing included` : `Showing ${visible.length} of ${questions.length} questions · solutions and timing included`}</p></div><div className="filter-select"><select value={props.filter} onChange={(event) => props.setFilter(event.target.value)} aria-label="Filter question review">{["All", "Correct", "Incorrect", "Skipped", "Slowest (> 2 mins)"].map((item) => <option key={item}>{item}</option>)}</select><ChevronDown size={14} /></div></div>
        <div className="review-list">{visible.length ? visible.map(({ question, index }) => {
          const answer = attempt.answers[question.id];
          const answered = hasValidAnswer(question, answer);
          const correct = matchesAnswer(question, answer);
          const selectedValue = Array.isArray(answer) ? answer.join(", ") : answer;
          const correctValue = Array.isArray(question.answer) ? question.answer.join(", ") : question.answer;
          return <article className="review-question" key={question.id}>
            <div className="review-q-head"><span className={`review-status ${!answered ? "status-skipped" : correct ? "status-correct" : "status-wrong"}`}>{!answered ? <span>—</span> : correct ? <Check size={14} /> : <X size={14} />}</span><span className="review-q-title">Question {String(index + 1).padStart(2, "0")}</span><span className="review-q-topic">{question.subject} · {question.subtopic}</span><span className="review-time"><Clock3 size={13} /> {longTime(attempt.times[question.id] ?? 0)}</span><span className="review-mark">{question.marks} mark{question.marks > 1 ? "s" : ""}</span></div>
            <p className="review-prompt">{renderInlineMath(question.prompt)}</p>
            <div className="answer-summary"><div className={`answer-box ${!answered ? "is-empty" : correct ? "is-right" : "is-wrong"}`}><span>Your answer</span><strong>{answered ? selectedValue : "Not answered"}</strong></div><div className="answer-box is-right"><span>Correct answer</span><strong>{correctValue}</strong></div></div>
            <div className="solution-box"><div className="solution-title"><span className="solution-icon"><BookOpen size={14} /></span><strong>Solution & key idea</strong></div><p>{renderInlineMath(question.explanation)}</p></div>
          </article>;
        }) : <EmptyState text="No questions match this filter." />}</div>
      </section>
      <section className="panel results-coach"><div className="coach-spark"><Zap size={19} /></div><div className="coach-copy"><span className="eyebrow">YOUR NEXT STEP</span><h2>Turn this review into a revision plan.</h2><p>Share your saved progress with an AI mentor for focused coaching.</p></div><button className="button button-primary" onClick={props.openPrompt}><Copy size={16} /> Export AI coach prompt</button></section>
    </div>
  );
}

export default App;
