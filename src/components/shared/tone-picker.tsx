"use client";

import { useRef, useState } from "react";
import { AudioLines, Check } from "lucide-react";
import { toast } from "sonner";
import { DEFAULT_SOUND_PREFS, TONES, playTone, type Tone } from "@/lib/sound";
import { cn } from "@/lib/utils";

/** Reminder tone choice: a grid of radio cards. Picking one also plays it. */
export function TonePicker({
  value,
  volume,
  onChange,
}: {
  value: Tone;
  volume: number;
  onChange: (tone: Tone) => void;
}) {
  const [playing, setPlaying] = useState<Tone | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  async function preview(tone: Tone) {
    const ok = await playTone(tone, volume);
    if (!ok) {
      toast.error("Your browser blocked the sound. Click anywhere on the page and try again.");
      return;
    }
    setPlaying(tone);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setPlaying(null), 900);
  }

  return (
    <fieldset>
      <legend className="text-body-sm mb-2 font-semibold">Sound</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {TONES.map((t) => {
          const selected = t.value === value;
          return (
            <label
              key={t.value}
              className={cn(
                "border-border relative flex cursor-pointer flex-col gap-0.5 rounded-2xl border px-3 py-2.5 transition-colors",
                "hover:bg-surface-soft has-[:focus-visible]:ring-accent has-[:focus-visible]:ring-2",
                selected && "border-accent bg-band",
              )}
            >
              <input
                type="radio"
                name="reminder-tone"
                value={t.value}
                checked={selected}
                className="sr-only"
                onChange={() => {
                  onChange(t.value);
                  void preview(t.value);
                }}
                // Clicking the already selected tone plays it again.
                onClick={() => {
                  if (selected) void preview(t.value);
                }}
              />
              <span className="text-body-sm flex items-center gap-1.5 font-semibold">
                {t.label}
                {playing === t.value ? (
                  <AudioLines className="text-accent-text size-4 animate-pulse" aria-hidden />
                ) : (
                  selected && <Check className="text-accent-text size-4" aria-hidden />
                )}
              </span>
              <span className="text-caption text-muted-strong">
                {t.hint}
                {t.value === DEFAULT_SOUND_PREFS.tone && " · default"}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
