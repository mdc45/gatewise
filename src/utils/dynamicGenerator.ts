import type { Branch, Difficulty, Question } from "../types";

export interface GeneratorFilter {
  branch: Branch;
  subject?: string;
  topic?: string;
  subtopic?: string;
  difficulty?: Difficulty;
}

interface Template {
  id: string;
  branch: Branch;
  subject: string;
  topic: string;
  subtopic: string;
  build(difficulty: Difficulty): Omit<Question, "id">;
}

function randomInt(min: number, max: number): number {
  const range = max - min + 1;
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    const limit = Math.floor(0x100000000 / range) * range;
    const value = new Uint32Array(1);
    do crypto.getRandomValues(value); while (value[0] >= limit);
    return min + value[0] % range;
  }
  return min + Math.floor(Math.random() * range);
}

function token(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID().replace(/-/g, "");
  }
  return `${Date.now().toString(36)}${randomInt(0, 0xffffffff).toString(36)}`;
}

function formatNumber(value: number, digits = 2): string {
  return Number(value.toFixed(digits)).toString();
}

function makeOptions(correct: string, candidates: string[]): string[] {
  const options = [correct];
  for (const candidate of candidates) {
    if (candidate !== correct && !options.includes(candidate)) options.push(candidate);
    if (options.length === 4) break;
  }
  let offset = 1;
  while (options.length < 4) {
    const candidate = `${correct} + ${offset++}`;
    if (!options.includes(candidate)) options.push(candidate);
  }
  return options;
}

const templates: Template[] = [
  {
    id: "circuit-divider",
    branch: "EE",
    subject: "Electric Circuits",
    topic: "DC Circuits",
    subtopic: "Voltage divider",
    build(difficulty) {
      const source = randomInt(2, 100) * 6;
      const upper = randomInt(1, 100);
      const lower = randomInt(2, 100);
      const correct = formatNumber(source * lower / (upper + lower));
      const distractors = makeOptions(correct, [
        formatNumber(source * upper / (upper + lower)),
        formatNumber(source / lower),
        formatNumber(source)
      ]).map((option) => `${option} V`);
      return {
        branch: "EE", subject: this.subject, topic: this.topic, subtopic: this.subtopic,
        type: "MCQ", difficulty, marks: 1,
        prompt: `A ${source} V source feeds a ${upper} kΩ resistor in series with a ${lower} kΩ resistor to ground. Find the open-circuit voltage across the ${lower} kΩ resistor.`,
        options: distractors, answer: `${correct} V`,
        explanation: `The series current is ${source}/(${upper}+${lower})=${formatNumber(source / (upper + lower))} mA. The output voltage is the drop across ${lower} kΩ: Vout=I×R=${formatNumber(source / (upper + lower))}×${lower}=${correct} V. Using the upper resistor in the divider numerator is a common error.`,
        isPYQ: false
      };
    }
  },
  {
    id: "circuit-thevenin-current",
    branch: "EE",
    subject: "Electric Circuits",
    topic: "Network Theorems",
    subtopic: "Thevenin equivalent",
    build(difficulty) {
      const voltage = randomInt(2, 100) * 6;
      const sourceResistance = randomInt(1, 100);
      const loadResistance = randomInt(1, 100);
      const current = formatNumber(voltage / (sourceResistance + loadResistance), 3);
      const correct = `${current} mA`;
      return {
        branch: "EE", subject: this.subject, topic: this.topic, subtopic: this.subtopic,
        type: "MCQ", difficulty, marks: 1,
        prompt: `A Thevenin source of ${voltage} V with Rth=${sourceResistance} kΩ supplies a ${loadResistance} kΩ load. Find the load current.`,
        options: makeOptions(correct, [
          `${formatNumber(voltage / loadResistance, 3)} mA`,
          `${formatNumber(voltage / sourceResistance, 3)} mA`,
          `${formatNumber(voltage / (sourceResistance * loadResistance), 3)} mA`
        ]),
        answer: correct,
        explanation: `The total series resistance is Rth+RL=${sourceResistance}+${loadResistance}=${sourceResistance + loadResistance} kΩ. Thus IL=Vth/(Rth+RL)=${voltage}/${sourceResistance + loadResistance} mA=${correct}.`,
        isPYQ: false
      };
    }
  },
  {
    id: "math-eigenvalue",
    branch: "EE",
    subject: "Engineering Mathematics",
    topic: "Linear Algebra",
    subtopic: "Eigenvalues",
    build(difficulty) {
      const first = randomInt(2, 1000);
      const second = randomInt(2, 1000);
      const high = Math.max(first, second);
      const low = Math.min(first, second);
      const correct = String(high);
      return {
        branch: "EE", subject: this.subject, topic: this.topic, subtopic: this.subtopic,
        type: "MCQ", difficulty, marks: 1,
        prompt: `For the upper-triangular matrix A = [[${first}, 3], [0, ${second}]], what is the larger eigenvalue?`,
        options: makeOptions(correct, [String(low), String(first + second), String(first * second)]),
        answer: correct,
        explanation: `The characteristic polynomial of an upper-triangular matrix is (λ−${first})(λ−${second}); its eigenvalues are its diagonal entries, ${first} and ${second}. The larger is ${high}.`,
        isPYQ: false
      };
    }
  },
  {
    id: "math-integral",
    branch: "EE",
    subject: "Engineering Mathematics",
    topic: "Calculus",
    subtopic: "Definite integrals",
    build(difficulty) {
      const coefficient = randomInt(1, 1000);
      const upper = randomInt(1, 100);
      const correct = String(coefficient * upper * upper / 2);
      return {
        branch: "EE", subject: this.subject, topic: this.topic, subtopic: this.subtopic,
        type: "MCQ", difficulty, marks: 1,
        prompt: `Evaluate ∫₀^${upper} ${coefficient}x dx.`,
        options: makeOptions(correct, [
          String(coefficient * upper),
          String(coefficient * upper * upper),
          String(upper * upper / 2)
        ]),
        answer: correct,
        explanation: `An antiderivative of ${coefficient}x is ${coefficient}x²/2. Evaluating from 0 to ${upper} gives ${coefficient}×${upper}²/2=${correct}.`,
        isPYQ: false
      };
    }
  },
  {
    id: "control-step-error",
    branch: "EE",
    subject: "Control Systems",
    topic: "Time Response",
    subtopic: "Steady-state error",
    build(difficulty) {
      const gain = randomInt(2, 1000);
      const correct = `1/${gain + 1}`;
      return {
        branch: "EE", subject: this.subject, topic: this.topic, subtopic: this.subtopic,
        type: "MCQ", difficulty, marks: 1,
        prompt: `A unity-feedback type-0 system has position error constant Kp=${gain}. Find the steady-state error to a unit-step input.`,
        options: makeOptions(correct, [`1/${gain}`, `${gain}/${gain + 1}`, `1/${gain + 2}`]),
        answer: correct,
        explanation: `For a unity-feedback type-0 system, step error ess=1/(1+Kp). Substituting Kp=${gain} gives ess=1/${gain + 1}. The distractor 1/Kp omits the unity term.`,
        isPYQ: false
      };
    }
  },
  {
    id: "control-ramp-error",
    branch: "EE",
    subject: "Control Systems",
    topic: "Time Response",
    subtopic: "Steady-state error",
    build(difficulty) {
      const numerator = randomInt(4, 1000);
      const pole = randomInt(1, 100);
      const correct = formatNumber(pole / numerator, 3);
      return {
        branch: "EE", subject: this.subject, topic: this.topic, subtopic: this.subtopic,
        type: "MCQ", difficulty, marks: 2,
        prompt: `For a unity-feedback system G(s)=${numerator}/[s(s+${pole})], find the steady-state error to a unit-ramp input.`,
        options: makeOptions(correct, [
          formatNumber(numerator / pole, 3),
          formatNumber(1 / numerator, 3),
          formatNumber(1 / (numerator + pole), 3)
        ]),
        answer: correct,
        explanation: `The system is type 1. Kv=lim(s→0)sG(s)=${numerator}/${pole}=${formatNumber(numerator / pole, 3)}. The unit-ramp error is 1/Kv=${pole}/${numerator}=${correct}.`,
        isPYQ: false
      };
    }
  },
  {
    id: "power-base-conversion",
    branch: "EE",
    subject: "Power Systems",
    topic: "Load Flow",
    subtopic: "Per-unit system",
    build(difficulty) {
      const oldBase = [25, 50, 100][randomInt(0, 2)];
      const newBase = oldBase * randomInt(2, 100);
      const oldValue = [0.05, 0.1, 0.15, 0.2][randomInt(0, 3)];
      const correct = formatNumber(oldValue * newBase / oldBase, 3);
      return {
        branch: "EE", subject: this.subject, topic: this.topic, subtopic: this.subtopic,
        type: "MCQ", difficulty, marks: 2,
        prompt: `A reactance is ${oldValue} pu on a ${oldBase} MVA base. With the voltage base unchanged, find it on a ${newBase} MVA base.`,
        options: makeOptions(correct, [
          formatNumber(oldValue * oldBase / newBase, 3),
          formatNumber(oldValue, 3),
          formatNumber(oldValue * newBase / oldBase + 0.1, 3)
        ]).map((option) => `${option} pu`),
        answer: `${correct} pu`,
        explanation: `With voltage base unchanged, Xnew=Xold×Sbase,new/Sbase,old. Therefore Xnew=${oldValue}×${newBase}/${oldBase}=${correct} pu. Reversing the base ratio gives an incorrect smaller value.`,
        isPYQ: false
      };
    }
  },
  {
    id: "machine-synchronous-speed",
    branch: "EE",
    subject: "Electrical Machines",
    topic: "Induction Machines",
    subtopic: "Synchronous speed",
    build(difficulty) {
      const frequency = [50, 60][randomInt(0, 1)];
      const poles = [2, 4, 6, 8][randomInt(0, 3)];
      const correct = String(120 * frequency / poles);
      return {
        branch: "EE", subject: this.subject, topic: this.topic, subtopic: this.subtopic,
        type: "MCQ", difficulty, marks: 1,
        prompt: `Find the synchronous speed of a ${poles}-pole machine supplied at ${frequency} Hz.`,
        options: makeOptions(correct, [String(60 * frequency / poles), String(120 * poles / frequency), String(60 * frequency)])
          .map((option) => `${option} rpm`),
        answer: `${correct} rpm`,
        explanation: `Synchronous speed is Ns=120f/P. Substitution gives Ns=120×${frequency}/${poles}=${correct} rpm. Using 60f/P misses the two-pole-pair conversion.`,
        isPYQ: false
      };
    }
  },
  {
    id: "machine-transformer-ratio",
    branch: "EE",
    subject: "Electrical Machines",
    topic: "Transformers",
    subtopic: "Turns ratio",
    build(difficulty) {
      const primaryTurns = randomInt(2, 1000);
      const secondaryTurns = randomInt(1, primaryTurns - 1);
      const primaryVoltage = primaryTurns * randomInt(10, 500);
      const secondaryVoltage = formatNumber(primaryVoltage * secondaryTurns / primaryTurns);
      const correct = `${secondaryVoltage} V`;
      return {
        branch: "EE", subject: this.subject, topic: this.topic, subtopic: this.subtopic,
        type: "MCQ", difficulty, marks: 1,
        prompt: `An ideal transformer has N₁:N₂=${primaryTurns}:${secondaryTurns} and V₁=${primaryVoltage} V. Find V₂.`,
        options: makeOptions(correct, [
          `${formatNumber(primaryVoltage * primaryTurns / secondaryTurns)} V`,
          `${primaryVoltage} V`,
          `${formatNumber(primaryVoltage * secondaryTurns)} V`
        ]),
        answer: correct,
        explanation: `For an ideal transformer V₂/V₁=N₂/N₁. Therefore V₂=${primaryVoltage}×${secondaryTurns}/${primaryTurns}=${correct}.`,
        isPYQ: false
      };
    }
  },
  {
    id: "machine-slip",
    branch: "EE",
    subject: "Electrical Machines",
    topic: "Induction Machines",
    subtopic: "Induction motor slip",
    build(difficulty) {
      const frequency = [50, 60][randomInt(0, 1)];
      const poles = [2, 4, 6, 8][randomInt(0, 3)];
      const synchronousSpeed = 120 * frequency / poles;
      const slipPercent = randomInt(2, 8);
      const rotorSpeed = synchronousSpeed * (1 - slipPercent / 100);
      const correct = `${slipPercent}%`;
      return {
        branch: "EE", subject: this.subject, topic: this.topic, subtopic: this.subtopic,
        type: "MCQ", difficulty, marks: 1,
        prompt: `A ${poles}-pole, ${frequency} Hz induction motor runs at ${formatNumber(rotorSpeed)} rpm. Find its slip.`,
        options: makeOptions(correct, [
          `${formatNumber(slipPercent / 100)}%`,
          `${formatNumber((synchronousSpeed - rotorSpeed) / rotorSpeed * 100)}%`,
          `${100 - slipPercent}%`
        ]),
        answer: correct,
        explanation: `Ns=120f/P=120×${frequency}/${poles}=${synchronousSpeed} rpm. Slip s=(Ns−N)/Ns×100=(${synchronousSpeed}−${formatNumber(rotorSpeed)})/${synchronousSpeed}×100=${correct}.`,
        isPYQ: false
      };
    }
  },
  {
    id: "aptitude-work-rate",
    branch: "EE",
    subject: "General Aptitude",
    topic: "Quantitative Aptitude",
    subtopic: "Time and work",
    build(difficulty) {
      const a = randomInt(2, 10000);
      const b = randomInt(2, 10000);
      const correct = formatNumber(a * b / (a + b), 2);
      return {
        branch: "EE", subject: this.subject, topic: this.topic, subtopic: this.subtopic,
        type: "MCQ", difficulty, marks: 1,
        prompt: `A can complete a job in ${a} days and B in ${b} days. How many days do they take working together?`,
        options: makeOptions(`${correct} days`, [
          `${formatNumber((a + b) / 2, 2)} days`,
          `${formatNumber(a + b, 2)} days`,
          `${formatNumber(Math.min(a, b), 2)} days`
        ]),
        answer: `${correct} days`,
        explanation: `Their combined daily rate is 1/${a}+1/${b}=(${a}+${b})/(${a}×${b}) of the job. Time is the reciprocal: ${a}×${b}/(${a}+${b})=${correct} days.`,
        isPYQ: false
      };
    }
  }
];

export function generateDynamicQuestions(filter: GeneratorFilter, count: number): Question[] {
  const available = templates.filter((template) =>
    (template.branch === filter.branch || template.subject === "General Aptitude")
    && (!filter.subject || template.subject === filter.subject)
    && (!filter.topic || template.topic === filter.topic)
    && (!filter.subtopic || template.subtopic === filter.subtopic)
  );
  if (!available.length || count <= 0) return [];

  const results: Question[] = [];
  for (let index = 0; index < count; index += 1) {
    const template = available[randomInt(0, available.length - 1)];
    const difficulty = filter.difficulty ?? (["Easy", "Medium", "Hard"] as Difficulty[])[randomInt(0, 2)];
    const generated = template.build.call(template, difficulty);
    results.push({
      id: `dyn-${template.id}-${token()}`,
      ...generated,
      branch: template.subject === "General Aptitude" ? filter.branch : generated.branch
    });
  }
  return results;
}
