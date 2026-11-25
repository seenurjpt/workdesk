/** Every reminder tone. The single source for the model, validation, settings and voice. */
export const TONE_VALUES = [
  "chime",
  "bell",
  "pop",
  "marimba",
  "dingdong",
  "sparkle",
  "digital",
] as const;
export type Tone = (typeof TONE_VALUES)[number];

export const TONES: { value: Tone; label: string; hint: string }[] = [
  { value: "chime", label: "Chime", hint: "Two soft rising notes" },
  { value: "bell", label: "Bell", hint: "A struck bell" },
  { value: "pop", label: "Pop", hint: "A short blip" },
  { value: "marimba", label: "Marimba", hint: "Warm wooden notes" },
  { value: "dingdong", label: "Ding-dong", hint: "A classic doorbell" },
  { value: "sparkle", label: "Sparkle", hint: "A quick bright arpeggio" },
  { value: "digital", label: "Digital", hint: "Two crisp beeps" },
];

export function isTone(value: unknown): value is Tone {
  return typeof value === "string" && (TONE_VALUES as readonly string[]).includes(value);
}

export interface SoundPrefs {
  enabled: boolean;
  tone: Tone;
  /** 0.1 – 1 */
  volume: number;
}

export const DEFAULT_SOUND_PREFS: SoundPrefs = { enabled: true, tone: "chime", volume: 0.6 };

export interface NoteSpec {
  /** Hz */
  freq: number;
  /** seconds from the start of the sound */
  start: number;
  /** seconds */
  duration: number;
  /** 0 – 1, relative loudness before master volume */
  gain: number;
  /** Oscillator shape. Defaults to a pure sine. */
  wave?: "sine" | "triangle";
}

export function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SOUND_PREFS.volume;
  return Math.min(1, Math.max(0.1, value));
}

/** The notes that make up each tone. Pure data, so it is easy to test and tune. */
export function toneSpec(tone: Tone): NoteSpec[] {
  switch (tone) {
    case "chime":
      // two rising notes (E5, A5)
      return [
        { freq: 659.25, start: 0, duration: 0.55, gain: 0.9 },
        { freq: 880, start: 0.16, duration: 0.8, gain: 0.8 },
      ];
    case "bell":
      // a struck bell: fundamental plus inharmonic partials, long decay
      return [
        { freq: 880, start: 0, duration: 1.4, gain: 0.8 },
        { freq: 880 * 2.76, start: 0, duration: 0.9, gain: 0.35 },
        { freq: 880 * 5.4, start: 0, duration: 0.5, gain: 0.18 },
      ];
    case "pop":
      // a short soft blip
      return [
        { freq: 520, start: 0, duration: 0.12, gain: 0.9 },
        { freq: 780, start: 0.07, duration: 0.14, gain: 0.7 },
      ];
    case "marimba": {
      // C5 E5 G5: short wooden strikes, each with a faint 4th harmonic for the "knock"
      const notes = [523.25, 659.25, 783.99];
      return notes.flatMap((freq, i) => [
        { freq, start: i * 0.11, duration: 0.42, gain: 0.85 },
        { freq: freq * 4, start: i * 0.11, duration: 0.08, gain: 0.15 },
      ]);
    }
    case "dingdong":
      // a two-tone doorbell: E5 then C5, both ringing out
      return [
        { freq: 659.25, start: 0, duration: 0.75, gain: 0.85 },
        { freq: 659.25 * 2, start: 0, duration: 0.3, gain: 0.12 },
        { freq: 523.25, start: 0.42, duration: 1.1, gain: 0.85 },
        { freq: 523.25 * 2, start: 0.42, duration: 0.4, gain: 0.12 },
      ];
    case "sparkle":
      // a fast rising C major arpeggio, bright triangle wave
      return [1046.5, 1318.51, 1567.98, 2093].map((freq, i) => ({
        freq,
        start: i * 0.065,
        duration: i === 3 ? 0.6 : 0.25,
        gain: 0.55,
        wave: "triangle" as const,
      }));
    case "digital":
      // two short crisp beeps
      return [
        { freq: 1046.5, start: 0, duration: 0.11, gain: 0.6, wave: "triangle" },
        { freq: 1046.5, start: 0.17, duration: 0.11, gain: 0.6, wave: "triangle" },
      ];
  }
}

let context: AudioContext | null = null;

function getContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (context) return context;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    context = new Ctor();
  } catch {
    return null;
  }
  return context;
}

/**
 * Browsers only allow sound after the person has interacted with the page. Call this from a
 * click or key handler so a later reminder can play without being blocked.
 */
export function unlockAudio(): void {
  const ctx = getContext();
  if (ctx && ctx.state === "suspended") void ctx.resume().catch(() => {});
}

/** Plays a tone. Resolves to false when the browser blocked it or audio is unavailable. */
export async function playTone(tone: Tone, volume: number): Promise<boolean> {
  const ctx = getContext();
  if (!ctx) return false;
  if (ctx.state === "suspended") {
    try {
      await ctx.resume();
    } catch {
      return false;
    }
  }
  if (ctx.state !== "running") return false;

  const master = ctx.createGain();
  master.gain.value = clampVolume(volume) * 0.35;
  master.connect(ctx.destination);
  const now = ctx.currentTime;

  for (const note of toneSpec(tone)) {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = note.wave ?? "sine";
    osc.frequency.value = note.freq;
    const t0 = now + note.start;
    // fast attack, exponential release: no clicks
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.exponentialRampToValueAtTime(note.gain, t0 + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + note.duration);
    osc.connect(env).connect(master);
    osc.start(t0);
    osc.stop(t0 + note.duration + 0.05);
  }
  return true;
}
