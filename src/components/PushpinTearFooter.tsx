import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { CSSProperties, FormEvent, PointerEvent, ReactNode } from "react";
import { ArrowUp, Check, Copy, GraduationCap, Send } from "lucide-react";
import "./PushpinTearFooter.css";

type Flap = { at: number; span: number; len: number; skew: number; dir: number; jag: number[] };
type Tear = { ys: number[]; rim: number[]; lag: number[]; flaps: Flap[] };

type TearLink = { label: string; href?: string; onClick?: () => void };
type IconLink = TearLink & { icon: ReactNode };
type FooterColumn = { title: string; links: TearLink[]; cta?: TearLink };

type PushpinTearFooterProps = {
  brand: string;
  name: string;
  logoAction?: () => void;
  socials?: IconLink[];
  email?: string;
  newsletter?: { label: string; placeholder?: string } | null;
  status?: TearLink | null;
  mark?: string | null;
  timeZone?: string;
  timeLabel?: string;
  columns: FooterColumn[];
  chat?: TearLink | null;
  sideLinks?: IconLink[];
  copyright: string;
  credit?: string;
  handle?: TearLink | null;
  sheet?: string;
  paper?: string;
  sheetInk?: string;
  paperInk?: string;
  seed?: number;
  height?: number | string;
  onSubscribe?: (email: string) => void;
  onRepin?: (seed: number) => void;
  className?: string;
};

const RIDGE_N = 84;
const START = 1.06;
const FLAPS = 6;

const clamp01 = (value: number) => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0);

function rng(seed: number) {
  let state = (Number.isFinite(seed) ? Math.floor(seed) : 0) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const XS: number[] = (() => {
  const random = rng(911);
  return Array.from({ length: RIDGE_N }, (_, index) => {
    const position = index / (RIDGE_N - 1);
    const jitter = index > 0 && index < RIDGE_N - 1 ? (random() - 0.5) * (0.8 / RIDGE_N) : 0;
    return -0.02 + position * 1.04 + jitter;
  });
})();

function ridgeFloor(x: number) {
  const distance = Math.abs(x - 0.5);
  if (distance < 0.13) return 0.39;
  if (distance < 0.25) return 0.43;
  return 0.5;
}

function makeTear(seed: number, n = RIDGE_N): Tear {
  const random = rng(seed);
  const phase = [random() * 6.283, random() * 6.283, random() * 6.283];
  const ys: number[] = [];
  const rim: number[] = [];
  const lag: number[] = [];

  for (let index = 0; index < n; index++) {
    const x = XS[Math.min(index, XS.length - 1)];
    const distance = Math.min(1, Math.abs(x - 0.5) * 2);
    const base = 0.43 + 0.3 * Math.pow(distance, 1.35);
    const wander = (
      0.022 * Math.sin(x * 7 + phase[0]) +
      0.016 * Math.sin(x * 13 + phase[1]) +
      0.01 * Math.sin(x * 29 + phase[2])
    ) * (0.45 + 0.55 * distance);
    const spike = random() < 0.16 ? 2.3 : 1;
    const jag = (random() - 0.5) * 0.022 * spike;
    ys.push(Math.min(0.8, Math.max(ridgeFloor(x), base + wander + jag)));
    rim.push(1.2 + random() * 3.6);
    lag.push(Math.min(0.48, distance * 0.4 + 0.04 + 0.03 * Math.sin(x * 23 + phase[1]) + random() * 0.012));
  }

  const slots = [0.05, 0.19, 0.33, 0.67, 0.81, 0.95];
  const up = random() < 0.5 ? [2, 4] : [1, 3];
  const flaps = slots.map((slot, index) => {
    const x = slot + (random() - 0.5) * 0.05;
    const span = 3 + Math.floor(random() * 5);
    const at = Math.max(0, Math.min(n - 1 - span, Math.round(x * (n - 1))));
    const dir = up.includes(index) ? -1 : 1;
    const outer = index === 0 || index === slots.length - 1;
    const len = dir < 0 ? 0.022 + random() * 0.022 : outer ? 0.085 + random() * 0.04 : 0.045 + random() * 0.05;
    return {
      at,
      span,
      len,
      skew: (random() - 0.5) * 1.1,
      dir,
      jag: [random() - 0.5, random() - 0.5, random() - 0.5, random() - 0.5]
    };
  });
  return { ys, rim, lag, flaps };
}

function easeTear(value: number) {
  const x = clamp01(value);
  if (x === 0 || x === 1) return x;
  const c1 = 0.9;
  return 1 + (c1 + 1) * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

function easeInOut(value: number) {
  const x = clamp01(value);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function introYs(tear: Tear, t: number) {
  return tear.ys.map((y, index) => START + (y - START) * easeTear((t - tear.lag[index]) / 0.5));
}

function morphYs(from: number[], to: Tear, t: number) {
  return to.ys.map((y, index) => {
    const previous = from[index] ?? y;
    return previous + (y - previous) * easeInOut((t - to.lag[index] * 0.6) / 0.6);
  });
}

function flapOpen(tear: Tear, flap: Flap, t: number) {
  return easeTear((t - tear.lag[flap.at] - 0.18) / 0.32);
}

function flapPoly(ys: number[], flap: Flap, width: number, height: number, open: number) {
  const end = Math.min(ys.length - 1, flap.at + flap.span);
  const top: number[][] = [];
  for (let index = flap.at; index <= end; index++) top.push([XS[index] * width, ys[index] * height]);
  const first = top[0];
  const last = top[top.length - 1];
  const midX = (first[0] + last[0]) / 2;
  const midY = (first[1] + last[1]) / 2;
  const length = flap.len * height * Math.max(0, open);
  const tip = [midX + flap.skew * length, midY + flap.dir * length];
  const side = (p: number[], q: number[], j0: number, j1: number) => {
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const sideLength = Math.hypot(dx, dy) || 1;
    const nx = -dy / sideLength;
    const ny = dx / sideLength;
    return [
      [p[0] + dx / 3 + nx * j0 * 0.22 * length, p[1] + dy / 3 + ny * j0 * 0.22 * length],
      [p[0] + (dx * 2) / 3 + nx * j1 * 0.22 * length, p[1] + (dy * 2) / 3 + ny * j1 * 0.22 * length]
    ];
  };
  return [...top, ...side(last, tip, flap.jag[0], flap.jag[1]), tip, ...side(tip, first, flap.jag[2], flap.jag[3])];
}

const round1 = (value: number) => Math.round(value * 10) / 10;

function polyD(points: number[][]) {
  return points.length ? "M" + points.map((point) => round1(point[0]) + " " + round1(point[1])).join("L") + "Z" : "";
}

function sheetD(ys: number[], width: number, height: number, offset?: number[]) {
  let path = "M-20 -20L" + (width + 20) + " -20";
  for (let index = ys.length - 1; index >= 0; index--) {
    path += "L" + round1(XS[index] * width) + " " + round1(ys[index] * height - (offset ? offset[index] : 0));
  }
  return path + "Z";
}

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return reduced;
}

function Clock({ timeZone, label }: { timeZone?: string; label: string }) {
  const [time, setTime] = useState(["--", "--"]);
  useEffect(() => {
    let formatter: Intl.DateTimeFormat;
    try {
      formatter = new Intl.DateTimeFormat("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
        ...(timeZone ? { timeZone } : {})
      });
    } catch (error) {
      console.error("Could not format the footer clock for the configured time zone.", error);
      formatter = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    }
    const tick = () => setTime(formatter.format(new Date()).split(":"));
    tick();
    const intervalId = window.setInterval(tick, 10_000);
    return () => window.clearInterval(intervalId);
  }, [timeZone]);
  return <span className="tpf-clock">{label} {time[0]}<i aria-hidden="true">:</i>{time[1]}</span>;
}

function Pin({ id }: { id: string }) {
  const base = "var(--tpf-sheet)";
  const highlight = "color-mix(in srgb, var(--tpf-sheet) 38%, var(--surface-highlight))";
  const low = "color-mix(in srgb, var(--tpf-sheet) 58%, var(--surface-shadow))";
  const deep = "color-mix(in srgb, var(--tpf-sheet) 34%, var(--surface-shadow))";
  const transition = { transition: "stop-color .7s ease" };
  const sides = (gradientId: string) => (
    <linearGradient id={gradientId} x1="0" x2="1" y1="0" y2="0">
      <stop offset="0" style={{ ...transition, stopColor: low }} />
      <stop offset=".24" style={{ ...transition, stopColor: base }} />
      <stop offset=".4" style={{ ...transition, stopColor: highlight }} />
      <stop offset=".58" style={{ ...transition, stopColor: base }} />
      <stop offset="1" style={{ ...transition, stopColor: deep }} />
    </linearGradient>
  );
  return (
    <svg viewBox="0 0 100 200" className="tpf-pin-svg" aria-hidden="true">
      <defs>
        {sides(id + "s")}
        <radialGradient id={id + "t"} cx=".38" cy=".3" r=".8">
          <stop offset="0" style={{ ...transition, stopColor: highlight }} />
          <stop offset=".55" style={{ ...transition, stopColor: base }} />
          <stop offset="1" style={{ ...transition, stopColor: low }} />
        </radialGradient>
        <linearGradient id={id + "n"} x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="var(--pin-metal-low)" />
          <stop offset=".4" stopColor="var(--pin-metal-highlight)" />
          <stop offset=".7" stopColor="var(--pin-metal-mid)" />
          <stop offset="1" stopColor="var(--pin-metal-deep)" />
        </linearGradient>
        <filter id={id + "b"} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="1.4" />
        </filter>
      </defs>
      <path d="M48.3 112h3.4l-.7 76-1 4-1-4z" fill={"url(#" + id + "n)"} />
      <ellipse cx="50" cy="191.5" rx="3.2" ry="1.1" fill="var(--surface-shadow)" opacity=".35" />
      <path d="M28 103v6.5a22 7 0 0 0 44 0V103z" fill={"url(#" + id + "s)"} />
      <ellipse cx="50" cy="103" rx="22" ry="7" fill={"url(#" + id + "t)"} />
      <path d="M41.5 38c1.6 16 4.6 26 3 36-1.8 10-13 19-14.6 29h40.2c-1.6-10-12.8-19-14.6-29-1.6-10 1.4-20 3-36z" fill={"url(#" + id + "s)"} />
      <path d="M16 22v14a34 13 0 0 0 68 0V22z" fill={"url(#" + id + "s)"} />
      <ellipse cx="50" cy="22" rx="34" ry="13" fill={"url(#" + id + "t)"} />
      <ellipse cx="50" cy="22" rx="33" ry="12.3" fill="none" stroke="var(--surface-highlight)" strokeOpacity=".28" strokeWidth=".8" />
      <ellipse cx="37" cy="17.5" rx="12" ry="4" fill="var(--surface-highlight)" opacity=".7" filter={"url(#" + id + "b)"} />
      <path d="M22 38c4 4.5 9.5 6.4 15 7" stroke="var(--surface-highlight)" strokeOpacity=".35" strokeWidth="2" fill="none" strokeLinecap="round" filter={"url(#" + id + "b)"} />
      <path d="M45 50c.8 8 1.6 14 .8 22" stroke="var(--surface-highlight)" strokeOpacity=".45" strokeWidth="1.6" fill="none" strokeLinecap="round" />
    </svg>
  );
}

function ActionLink({
  link,
  className,
  children
}: {
  link: TearLink;
  className?: string;
  children?: ReactNode;
}) {
  const content = children ?? link.label;
  if (link.onClick) {
    return <button type="button" className={className} onClick={link.onClick}>{content}</button>;
  }
  if (link.href) {
    const external = /^https?:/.test(link.href);
    return <a className={className} href={link.href} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{content}</a>;
  }
  return <span className={className}>{content}</span>;
}

export default function PushpinTearFooter({
  brand,
  name,
  logoAction,
  socials = [],
  email,
  newsletter = null,
  status = null,
  mark,
  timeZone,
  timeLabel = "LOCAL",
  columns,
  chat = null,
  sideLinks = [],
  copyright,
  credit,
  handle = null,
  sheet = "var(--accent-primary)",
  paper = "var(--bg)",
  sheetInk = "var(--footer-sheet-ink)",
  paperInk = "var(--text)",
  seed = 7,
  height = "clamp(620px, 72svh, 720px)",
  onSubscribe,
  onRepin,
  className = ""
}: PushpinTearFooterProps) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const rootRef = useRef<HTMLElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const sheetRef = useRef<SVGPathElement>(null);
  const rimRef = useRef<SVGPathElement>(null);
  const flapRefs = useRef<(SVGPathElement | null)[]>([]);
  const gradRefs = useRef<(SVGLinearGradientElement | null)[]>([]);
  const pinRef = useRef<HTMLButtonElement>(null);
  const timers = useRef<number[]>([]);
  const reducedMotion = useReducedMotion();
  const [stage, setStage] = useState(0);
  const [hit, setHit] = useState(false);
  const [visible, setVisible] = useState(false);
  const [pinState, setPinState] = useState<"idle" | "lift" | "stab">("idle");
  const [sent, setSent] = useState(false);
  const [address, setAddress] = useState("");
  const [toast, setToast] = useState("");
  const [grain, setGrain] = useState("");
  const animation = useRef({
    width: 0,
    height: 0,
    tear: makeTear(seed),
    previous: null as Tear | null,
    from: [] as number[],
    ys: [] as number[],
    mode: "wait" as "wait" | "intro" | "morph" | "rest",
    startedAt: 0,
    duration: 1,
    raf: 0,
    pointerX: -1e4,
    pointerY: -1e4,
    lift: new Array(FLAPS).fill(0) as number[],
    reducedMotion: false,
    busy: false,
    seed
  });
  const state = animation.current;
  state.reducedMotion = reducedMotion;

  const later = (callback: () => void, delay: number) => {
    timers.current.push(window.setTimeout(callback, delay));
  };

  const drawFrame = useCallback((now: number) => {
    state.raf = 0;
    const { width, height: stageHeight, tear } = state;
    if (!width || !stageHeight) return;
    let busy = false;
    let ys: number[];
    const open = new Array(FLAPS).fill(1);
    const oldOpen = new Array(FLAPS).fill(0);

    if (state.mode === "wait") {
      ys = tear.ys.map(() => START);
      open.fill(0);
    } else if (state.mode === "intro") {
      const progress = (now - state.startedAt) / state.duration;
      ys = introYs(tear, Math.min(1, progress));
      tear.flaps.forEach((flap, index) => { open[index] = flapOpen(tear, flap, Math.min(1, progress)); });
      if (progress >= 1) state.mode = "rest";
      else busy = true;
    } else if (state.mode === "morph") {
      const progress = (now - state.startedAt) / state.duration;
      ys = morphYs(state.from, tear, Math.min(1, progress));
      open.fill(easeTear((progress - 0.5) / 0.5));
      oldOpen.fill(1 - easeInOut(progress / 0.35));
      if (progress >= 1) state.mode = "rest";
      else busy = true;
    } else {
      ys = tear.ys;
    }

    state.ys = ys;
    tear.flaps.forEach((flap, index) => {
      const end = Math.min(ys.length - 1, flap.at + flap.span);
      const midX = ((XS[flap.at] + XS[end]) / 2) * width;
      const midY = ((ys[flap.at] + ys[end]) / 2) * stageHeight;
      const target = state.reducedMotion
        ? 0
        : clamp01(1 - Math.hypot(state.pointerX - midX, state.pointerY - midY) / (0.2 * Math.max(width, 520)));
      state.lift[index] += (target - state.lift[index]) * 0.14;
      if (Math.abs(target - state.lift[index]) > 0.003) busy = true;
      open[index] *= 1 + 0.32 * state.lift[index];
    });

    sheetRef.current?.setAttribute("d", sheetD(ys, width, stageHeight, tear.rim));
    rimRef.current?.setAttribute("d", sheetD(ys, width, stageHeight));
    const drawFlap = (index: number, flap: Flap | undefined, amount: number) => {
      const element = flapRefs.current[index];
      const gradient = gradRefs.current[index];
      if (!element || !gradient) return;
      if (!flap || amount < 0.01) {
        element.setAttribute("d", "");
        return;
      }
      const points = flapPoly(ys, flap, width, stageHeight, amount);
      element.setAttribute("d", polyD(points));
      const end = Math.min(ys.length - 1, flap.at + flap.span);
      const tip = points[flap.span + 3];
      gradient.setAttribute("x1", String(((XS[flap.at] + XS[end]) / 2) * width));
      gradient.setAttribute("y1", String(((ys[flap.at] + ys[end]) / 2) * stageHeight));
      gradient.setAttribute("x2", String(tip[0]));
      gradient.setAttribute("y2", String(tip[1]));
    };

    for (let index = 0; index < FLAPS; index++) {
      drawFlap(index, tear.flaps[index], open[index]);
      drawFlap(FLAPS + index, state.previous?.flaps[index], oldOpen[index]);
    }
    if (busy) state.raf = requestAnimationFrame(drawFrame);
  }, [state]);

  const kick = useCallback(() => {
    if (!state.raf && typeof requestAnimationFrame !== "undefined") {
      state.raf = requestAnimationFrame(drawFrame);
    }
  }, [state, drawFrame]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const resize = () => {
      state.width = root.clientWidth;
      state.height = root.clientHeight;
      const svg = svgRef.current;
      if (svg) {
        svg.setAttribute("width", String(state.width));
        svg.setAttribute("height", String(state.height));
        svg.setAttribute("viewBox", `0 0 ${state.width} ${state.height}`);
      }
      kick();
    };
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(resize);
      observer.observe(root);
      resize();
      return () => {
        observer.disconnect();
        cancelAnimationFrame(state.raf);
        state.raf = 0;
      };
    }
    window.addEventListener("resize", resize);
    resize();
    return () => {
      window.removeEventListener("resize", resize);
      cancelAnimationFrame(state.raf);
      state.raf = 0;
    };
  }, [state, kick]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0.22 });
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 160;
    const context = canvas.getContext("2d");
    if (!context) return;
    const image = context.createImageData(160, 160);
    const random = rng(42);
    for (let index = 0; index < image.data.length; index += 4) {
      const value = random() < 0.5 ? 0 : 255;
      image.data[index] = image.data[index + 1] = image.data[index + 2] = value;
      image.data[index + 3] = Math.floor(random() * 46);
    }
    context.putImageData(image, 0, 0);
    setGrain(canvas.toDataURL());
  }, []);

  useEffect(() => {
    if (!visible || stage > 0) return;
    if (reducedMotion) {
      setStage(3);
      state.mode = "rest";
      kick();
      return;
    }
    setStage(1);
    later(() => setStage(2), 640);
    later(() => {
      setHit(true);
      setStage(3);
      state.mode = "intro";
      state.startedAt = performance.now();
      state.duration = 1550;
      kick();
    }, 1140);
    later(() => setHit(false), 1480);
  }, [visible, stage, reducedMotion, state, kick]);

  useEffect(() => () => {
    timers.current.forEach((timer) => window.clearTimeout(timer));
    cancelAnimationFrame(state.raf);
  }, [state]);

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const root = rootRef.current;
    if (!root || state.reducedMotion) return;
    const rect = root.getBoundingClientRect();
    if (!rect.width) return;
    state.pointerX = event.clientX - rect.left;
    state.pointerY = event.clientY - rect.top;
    const tilt = Math.max(-9, Math.min(9, (state.pointerX / rect.width - 0.5) * 18));
    pinRef.current?.style.setProperty("--tilt", `${tilt.toFixed(2)}deg`);
    kick();
  };

  const onPointerLeave = () => {
    state.pointerX = state.pointerY = -1e4;
    pinRef.current?.style.setProperty("--tilt", "0deg");
    kick();
  };

  const repin = () => {
    if (state.busy || stage < 3) return;
    const nextSeed = state.seed + 1;
    const swap = () => {
      state.seed = nextSeed;
      state.previous = state.tear;
      state.from = state.ys.length ? state.ys : state.tear.ys;
      state.tear = makeTear(nextSeed);
    };
    if (reducedMotion) {
      swap();
      state.previous = null;
      state.mode = "rest";
      kick();
      onRepin?.(nextSeed);
      return;
    }
    state.busy = true;
    setPinState("lift");
    later(() => {
      swap();
      state.mode = "morph";
      state.startedAt = performance.now();
      state.duration = 1150;
      kick();
    }, 300);
    later(() => setPinState("stab"), 1280);
    later(() => {
      setPinState("idle");
      state.busy = false;
      onRepin?.(nextSeed);
    }, 1720);
  };

  const flash = (message: string) => {
    setToast(message);
    later(() => setToast(""), 1600);
  };
  const copyEmail = () => {
    if (!email) return;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(email).then(() => flash("Email copied"), () => flash("Could not copy email"));
    } else {
      flash("Copying is not supported in this browser");
    }
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = address.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return flash("Enter a valid email address");
    if (!onSubscribe) return;
    onSubscribe(value);
    setSent(true);
  };

  const style = {
    height: typeof height === "number" ? `${height}px` : height,
    "--tpf-sheet": sheet,
    "--tpf-paper": paper,
    "--tpf-on-sheet": sheetInk,
    "--tpf-on-paper": paperInk,
    "--tpf-rim": "color-mix(in srgb, var(--tpf-paper) 40%, var(--surface-highlight))",
    "--tpf-sans": "inherit"
  } as CSSProperties;
  const columnsToRender = columns.slice(0, 2);
  const indexStyle = (index: number) => ({ "--i": index }) as CSSProperties;
  const classNames = [
    "tpf",
    stage >= 1 && "s1",
    stage >= 2 && "s2",
    stage >= 3 && "s3",
    hit && "is-hit",
    className
  ].filter(Boolean).join(" ");

  return (
    <footer ref={rootRef} className={classNames} style={style} onPointerMove={onPointerMove} onPointerLeave={onPointerLeave}>
      <svg ref={svgRef} className="tpf-stage" aria-hidden="true">
        <defs>
          <radialGradient id={uid + "v"} cx=".5" cy=".78" r=".75">
            <stop offset=".45" stopColor="var(--surface-highlight)" stopOpacity="0" />
            <stop offset="1" stopColor="var(--surface-shadow)" stopOpacity=".07" />
          </radialGradient>
          <linearGradient id={uid + "l"} x1="0" y1="0" x2=".35" y2="1">
            <stop offset="0" stopColor="var(--surface-highlight)" stopOpacity=".13" />
            <stop offset=".55" stopColor="var(--surface-highlight)" stopOpacity="0" />
            <stop offset="1" stopColor="var(--surface-shadow)" stopOpacity=".12" />
          </linearGradient>
          {grain && (
            <pattern id={uid + "g"} width="160" height="160" patternUnits="userSpaceOnUse">
              <image href={grain} width="160" height="160" />
            </pattern>
          )}
          <filter id={uid + "d"} x="-5%" y="-5%" width="110%" height="120%">
            <feDropShadow dx="0" dy="3" stdDeviation="3.5" floodColor="var(--surface-shadow)" floodOpacity=".22" />
          </filter>
          <filter id={uid + "f"} x="-30%" y="-30%" width="160%" height="170%">
            <feDropShadow dx="-2" dy="4" stdDeviation="4" floodColor="var(--surface-shadow)" floodOpacity=".2" />
          </filter>
          {Array.from({ length: FLAPS * 2 }, (_, index) => (
            <linearGradient key={index} id={uid + "fg" + index} ref={(element) => { gradRefs.current[index] = element; }} gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor="color-mix(in srgb, var(--tpf-paper) 78%, var(--tpf-sheet))" />
              <stop offset=".5" stopColor="color-mix(in srgb, var(--tpf-paper) 65%, var(--surface-highlight))" />
              <stop offset="1" stopColor="var(--surface-highlight)" />
            </linearGradient>
          ))}
          <path id={uid + "s"} ref={sheetRef} />
        </defs>
        <rect className="tpf-paper" width="100%" height="100%" />
        <rect width="100%" height="100%" fill={"url(#" + uid + "v)"} style={{ mixBlendMode: "multiply" }} />
        {grain && <rect width="100%" height="100%" fill={"url(#" + uid + "g)"} opacity=".24" />}
        <g className="tpf-sheet-g" filter={"url(#" + uid + "d)"}>
          <path ref={rimRef} className="tpf-rim" />
          <use href={"#" + uid + "s"} className="tpf-sheet" />
        </g>
        <use href={"#" + uid + "s"} fill={"url(#" + uid + "l)"} />
        {grain && <use href={"#" + uid + "s"} fill={"url(#" + uid + "g)"} opacity=".4" />}
        <g filter={"url(#" + uid + "f)"}>
          {Array.from({ length: FLAPS * 2 }, (_, index) => (
            <path key={index} ref={(element) => { flapRefs.current[index] = element; }} fill={"url(#" + uid + "fg" + index + ")"} />
          ))}
        </g>
      </svg>

      <div className="tpf-z tpf-top">
        <div className="tpf-row tpf-h" style={indexStyle(0)}>
          <button type="button" className="tpf-ib tpf-up" onClick={() => window.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" })} aria-label="Back to top" title="Back to top">
            <ArrowUp className="tpf-ico" aria-hidden="true" />
          </button>
          {socials.map((link, index) => (
            <ActionLink key={index} link={link} className="tpf-ib" >
              {link.icon}
            </ActionLink>
          ))}
        </div>
        <button type="button" className="tpf-logo tpf-h" style={indexStyle(1)} onClick={logoAction} disabled={!logoAction} aria-label={`${name}, dashboard`}>
          <span className="tpf-gatewise-mark"><GraduationCap aria-hidden="true" /></span>
        </button>
        <div className="tpf-h tpf-mail-wrap" style={indexStyle(2)}>
          {email && (
            <button type="button" className="tpf-mail" onClick={copyEmail} aria-label={`Copy ${email}`} title="Copy email">
              <span>{email}</span><Copy className="tpf-ico" aria-hidden="true" />
            </button>
          )}
          <span className={"tpf-toast" + (toast ? " on" : "")} role="status" aria-live="polite">{toast}</span>
        </div>
      </div>

      {newsletter && onSubscribe && (
        <form className="tpf-z tpf-news tpf-h" style={indexStyle(3)} onSubmit={submit}>
          <label htmlFor={uid + "email"}>{newsletter.label}</label>
          <div className="tpf-pill" data-sent={sent}>
            <input id={uid + "email"} type="email" placeholder={newsletter.placeholder} autoComplete="email" value={address} disabled={sent} onChange={(event) => setAddress(event.target.value)} />
            <span className="tpf-sent" aria-live="polite">{sent ? <><Check className="tpf-ico" /> Subscription submitted</> : null}</span>
            <button type="submit" className="tpf-knob" aria-label="Subscribe" disabled={sent}><Send className="tpf-ico" aria-hidden="true" /></button>
          </div>
        </form>
      )}

      {mark && <span className="tpf-z tpf-flank tpf-h tpf-mark-left" style={{ ...indexStyle(4), left: "24%" }}>{mark}</span>}
      <span className="tpf-z tpf-flank tpf-h tpf-mark-right" style={{ ...indexStyle(4), left: "76%" }} title="Local time">
        <Clock timeZone={timeZone} label={timeLabel} />
      </span>

      {status && (
        <>
          <div className="tpf-z tpf-status tpf-h" style={indexStyle(5)}>
            <i className="tpf-live" aria-hidden="true" />
            {status.onClick || status.href
              ? <ActionLink link={status}>{status.label}</ActionLink>
              : <span>{status.label}</span>}
          </div>
          <span className="tpf-z tpf-badge" aria-hidden="true">
            <span className="tpf-h" style={{ ...indexStyle(6), display: "block", width: "100%", height: "100%" }}>
              <svg viewBox="0 0 24 24" className="tpf-seal">
                <path d="M12 2.5 14.5 4l3-.2 1.4 2.7 2.6 1.5-.3 3 1.1 2.8-2.1 2.1-.6 2.9-2.9.7-2 2.2-2.8-1-2.8 1-2-2.2-2.9-.7-.6-2.9-2.1-2.1 1.1-2.8-.3-3L5.9 6.5l1.4-2.7 3 .2z" fill="currentColor" />
                <path d="m8 12.2 2.5 2.4 5.3-5.2" fill="none" stroke="var(--tpf-paper)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
          </span>
        </>
      )}

      {columnsToRender.map((column, columnIndex) => (
        <nav key={column.title} className={"tpf-z tpf-col tpf-h " + (columnIndex ? "r" : "l")} style={indexStyle(6 + columnIndex)} aria-label={column.title}>
          <h3>{column.title}<span className="tpf-squiggle" aria-hidden="true">⌁</span></h3>
          <ul>
            {column.links.map((link) => <li key={link.label}><ActionLink link={link} /></li>)}
          </ul>
          {column.cta && <ActionLink link={column.cta} className="tpf-big" />}
        </nav>
      ))}

      <button ref={pinRef} type="button" className="tpf-pin" data-pin={pinState} onClick={repin} disabled={stage < 3 || state.busy} aria-label="Re-pin and tear a new edge" title="Pull the pin">
        <span className="tpf-shadow" aria-hidden="true" />
        <span className="tpf-tilt"><span className="tpf-drop"><span className="tpf-body"><Pin id={uid + "p"} /></span></span></span>
      </button>

      <div className="tpf-z tpf-brand tpf-ink">
        <div className="tpf-brand-top tpf-p" style={indexStyle(0)}>
          <span className="tpf-eye">{name}</span>
          {chat && (
            <ActionLink link={chat} className="tpf-bub">
              <span className="tpf-dots" aria-hidden="true"><i /><i /><i /></span>
              <b>{chat.label}</b>
            </ActionLink>
          )}
        </div>
        <button type="button" className="tpf-word" onClick={logoAction} disabled={!logoAction} aria-label={`${brand}, dashboard`}><span>{brand}</span></button>
      </div>

      {sideLinks.slice(0, 2).map((link, index) => (
        <span key={link.label} className={"tpf-z tpf-side tpf-ink tpf-p " + (index ? "r" : "l")} style={{ ...indexStyle(1 + index), left: index ? "71.5%" : "29.5%" }}>
          {link.onClick || link.href ? <ActionLink link={link}>{<><span>{link.label}</span>{link.icon}</>}</ActionLink> : <><span>{link.label}</span>{link.icon}</>}
        </span>
      ))}

      <div className="tpf-z tpf-foot tpf-ink">
        <span className="tpf-p" style={indexStyle(3)}>{copyright}</span>
        {credit && <span className="tpf-credit tpf-p" style={indexStyle(4)}>{credit}</span>}
        {handle && <ActionLink link={handle} className="tpf-handle tpf-p" />}
      </div>
    </footer>
  );
}
