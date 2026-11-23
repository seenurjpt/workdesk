"use client";

/**
 * How the voice assistant sounds: on/off, which voice, how fast. Kept per device in
 * localStorage (not on the account) because voices come from the browser and operating system,
 * so every device has a different list.
 *
 * `speak()` lives here too, so the assistant and the Settings preview sound exactly the same.
 */

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { recognitionLang } from "@/hooks/use-speech-input";

/** Same key the panel's speaker button has always used, so existing choices carry over. */
const MUTED_KEY = "workdesk:voice-replies-muted";
const VOICE_KEY = "workdesk:voice-name";
const RATE_KEY = "workdesk:voice-rate";

export const RATE_MIN = 0.7;
export const RATE_MAX = 1.5;
const DEFAULT_RATE = 1.05;

export interface VoicePrefs {
  muted: boolean;
  /** `voiceURI` of the chosen voice; "" = pick the best available automatically. */
  voice: string;
  rate: number;
}

const DEFAULTS: VoicePrefs = { muted: false, voice: "", rate: DEFAULT_RATE };

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* storage blocked: the choice lasts until reload */
  }
}

let cached: VoicePrefs | null = null;
const listeners = new Set<() => void>();

export function getVoicePrefs(): VoicePrefs {
  if (typeof window === "undefined") return DEFAULTS;
  if (cached) return cached;
  const rate = Number(read(RATE_KEY));
  cached = {
    muted: read(MUTED_KEY) === "1",
    voice: read(VOICE_KEY) ?? "",
    rate: rate >= RATE_MIN && rate <= RATE_MAX ? rate : DEFAULT_RATE,
  };
  return cached;
}

export function setVoicePrefs(patch: Partial<VoicePrefs>) {
  const next = { ...getVoicePrefs(), ...patch };
  if (patch.muted !== undefined) write(MUTED_KEY, next.muted ? "1" : "0");
  if (patch.voice !== undefined) write(VOICE_KEY, next.voice);
  if (patch.rate !== undefined) write(RATE_KEY, String(next.rate));
  cached = next;
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key && ![MUTED_KEY, VOICE_KEY, RATE_KEY].includes(e.key)) return;
    cached = null; // changed in another tab
    cb();
  };
  listeners.add(cb);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

/** Live voice preferences; defaults during SSR. */
export function useVoicePrefs(): [VoicePrefs, (patch: Partial<VoicePrefs>) => void] {
  const prefs = useSyncExternalStore(subscribe, getVoicePrefs, () => DEFAULTS);
  return [prefs, useCallback((patch: Partial<VoicePrefs>) => setVoicePrefs(patch), [])];
}

/* ---------- voices ---------- */

function synth(): SpeechSynthesis | null {
  return typeof window !== "undefined" && "speechSynthesis" in window
    ? window.speechSynthesis
    : null;
}

/** Names that usually mean a good, natural-sounding voice. */
const NATURAL = /natural|neural|online|google|samantha|aria|jenny|guy|siri|premium|enhanced/i;

/**
 * The browser's voices, kept up to date (Chrome loads them lazily and fires `voiceschanged`).
 * English first (replies are in English), natural-sounding ones first within that.
 */
export function useSpeechVoices(): SpeechSynthesisVoice[] {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  useEffect(() => {
    const s = synth();
    if (!s) return;
    const load = () => setVoices(sortVoices(s.getVoices()));
    load();
    s.addEventListener("voiceschanged", load);
    return () => s.removeEventListener("voiceschanged", load);
  }, []);
  return voices;
}

function sortVoices(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice[] {
  const rank = (v: SpeechSynthesisVoice) =>
    (v.lang.toLowerCase().startsWith("en") ? 0 : 2) + (NATURAL.test(v.name) ? 0 : 1);
  return [...voices].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/** "Google UK English Female (en-GB)" → readable label for the picker. */
export function voiceLabel(v: SpeechSynthesisVoice): string {
  const name = v.name.replace(/^Microsoft\s+/, "").replace(/\s+-\s+.*$/, "");
  return `${name} · ${v.lang}${v.localService ? "" : " · online"}`;
}

function autoVoice(voices: SpeechSynthesisVoice[], lang: string): SpeechSynthesisVoice | undefined {
  const english = voices.filter((v) => v.lang.toLowerCase().startsWith("en"));
  return (
    english.find((v) => v.lang === lang && NATURAL.test(v.name)) ??
    english.find((v) => NATURAL.test(v.name)) ??
    english.find((v) => v.lang === lang) ??
    english.find((v) => v.default) ??
    english[0]
  );
}

/** The voice that will actually be used: the chosen one if this device has it, else automatic. */
export function resolveVoice(prefs = getVoicePrefs()): SpeechSynthesisVoice | undefined {
  const voices = synth()?.getVoices() ?? [];
  return (
    (prefs.voice ? voices.find((v) => v.voiceURI === prefs.voice) : undefined) ??
    autoVoice(voices, recognitionLang())
  );
}

/* ---------- speaking ---------- */

/**
 * Held at module level: Chrome can garbage-collect an utterance that nothing references while
 * it is still speaking, and then `onend` never fires (the orb would pulse forever).
 */
let current: SpeechSynthesisUtterance | null = null;

/**
 * Reads `text` aloud with the user's voice and speed. Does nothing when replies are muted,
 * unless `force` (the Settings preview).
 */
export function speak(
  text: string,
  { onSpeaking, force = false }: { onSpeaking?: (speaking: boolean) => void; force?: boolean } = {},
) {
  try {
    const s = synth();
    const prefs = getVoicePrefs();
    if (!s || (prefs.muted && !force)) return;
    s.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const voice = resolveVoice(prefs);
    u.lang = voice?.lang ?? recognitionLang();
    if (voice) u.voice = voice;
    u.rate = prefs.rate;
    u.onstart = () => onSpeaking?.(true);
    u.onend = u.onerror = () => {
      if (current === u) current = null;
      onSpeaking?.(false);
    };
    current = u;
    // Chrome drops an utterance queued in the same tick as cancel(), and can be left paused after
    // speech recognition ends; a short delay and resume() avoid both.
    setTimeout(() => {
      if (current !== u) return;
      s.resume();
      s.speak(u);
    }, 60);
  } catch {
    /* no speech synthesis: the reply is still shown */
  }
}

export function stopSpeaking() {
  try {
    current = null;
    synth()?.cancel();
  } catch {
    /* ignore */
  }
}
