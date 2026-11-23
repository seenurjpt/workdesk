"use client";

import { useState, useSyncExternalStore } from "react";
import { Play, Rabbit, Square, Turtle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { ElasticSlider } from "@/components/ui/elastic-slider";
import { ASSISTANT_NAME } from "@/lib/voice-commands";
import {
  RATE_MAX,
  RATE_MIN,
  resolveVoice,
  speak,
  stopSpeaking,
  useSpeechVoices,
  useVoicePrefs,
  voiceLabel,
} from "@/lib/voice-prefs";

const AUTO = "auto";
const noop = () => () => {};
const isEnglish = (v: SpeechSynthesisVoice) => v.lang.toLowerCase().startsWith("en");

/**
 * Settings → Voice assistant: spoken replies on/off, which voice, how fast, with a preview.
 * Saved instantly on this device (voices differ between browsers and computers).
 */
export function VoiceSettings({ firstName }: { firstName?: string }) {
  const [prefs, setPrefs] = useVoicePrefs();
  const voices = useSpeechVoices();
  const [showAll, setShowAll] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const supported = useSyncExternalStore(
    noop,
    () => "speechSynthesis" in window,
    () => true,
  );

  if (!supported) {
    return (
      <p className="text-body-sm text-muted-strong">
        This browser can&apos;t read replies aloud. The assistant still shows them in its panel.
      </p>
    );
  }

  const english = voices.filter(isEnglish);
  const saved = prefs.voice ? voices.find((v) => v.voiceURI === prefs.voice) : undefined;
  // Replies are in English, so English voices by default; the saved one always stays listed.
  const listed = (showAll || english.length === 0 ? voices : english).filter((v) => v !== saved);
  const options = saved ? [saved, ...listed] : listed;
  const auto = voices.length ? resolveVoice({ ...prefs, voice: "" }) : undefined;
  const missing = Boolean(prefs.voice) && voices.length > 0 && !saved;

  const preview = () => {
    if (previewing) {
      stopSpeaking();
      setPreviewing(false);
      return;
    }
    speak(
      `Hi${firstName ? ` ${firstName}` : ""}! I'm ${ASSISTANT_NAME}. This is how I'll sound when I answer you. You have two tasks due today.`,
      { force: true, onSpeaking: setPreviewing },
    );
  };

  return (
    <div className="space-y-4">
      <label className="text-body-sm flex items-center gap-3 font-semibold">
        <input
          type="checkbox"
          className="size-5 accent-[var(--accent)]"
          checked={!prefs.muted}
          onChange={(e) => {
            if (!e.target.checked) stopSpeaking();
            setPrefs({ muted: !e.target.checked });
          }}
        />
        Read replies aloud
      </label>

      <div className={prefs.muted ? "space-y-4 opacity-60" : "space-y-4"}>
        <div>
          <Label htmlFor="s-voice">Voice</Label>
          <Select
            id="s-voice"
            value={saved ? saved.voiceURI : AUTO}
            onValueChange={(value) => {
              setPrefs({ voice: value === AUTO ? "" : value });
              // Let them hear it straight away.
              setTimeout(() => {
                speak(
                  `Hi${firstName ? ` ${firstName}` : ""}! I'm ${ASSISTANT_NAME}, and this is my voice.`,
                  {
                    force: true,
                    onSpeaking: setPreviewing,
                  },
                );
              }, 0);
            }}
          >
            <option value={AUTO}>
              {auto ? `Automatic (${voiceLabel(auto)})` : "Automatic (best available)"}
            </option>
            {options.map((v) => (
              <option key={v.voiceURI} value={v.voiceURI}>
                {voiceLabel(v)}
              </option>
            ))}
          </Select>
          {missing && (
            <p className="text-caption text-warning mt-1.5">
              The voice you picked isn&apos;t available in this browser, so the automatic one is
              used.
            </p>
          )}
          {english.length > 0 && english.length < voices.length && (
            <label className="text-caption text-muted-strong mt-2 flex items-center gap-2">
              <input
                type="checkbox"
                className="size-4 accent-[var(--accent)]"
                checked={showAll}
                onChange={(e) => setShowAll(e.target.checked)}
              />
              Show voices for other languages ({voices.length - english.length} more)
            </label>
          )}
        </div>

        <div className="grid items-end gap-4 sm:grid-cols-[1fr_auto]">
          <div>
            <Label id="s-voice-rate-label">Speed</Label>
            <ElasticSlider
              id="s-voice-rate"
              aria-labelledby="s-voice-rate-label"
              leftIcon={<Turtle className="size-5" />}
              rightIcon={<Rabbit className="size-5" />}
              min={RATE_MIN}
              max={RATE_MAX}
              step={0.05}
              value={prefs.rate}
              display={`${prefs.rate.toFixed(2)}×`}
              onValueChange={(rate) => setPrefs({ rate })}
            />
          </div>
          <Button variant="secondary" onClick={preview} aria-pressed={previewing}>
            {previewing ? (
              <Square className="size-4" aria-hidden />
            ) : (
              <Play className="size-4" aria-hidden />
            )}
            {previewing ? "Stop" : "Preview"}
          </Button>
        </div>
      </div>

      <p className="text-caption text-muted-strong">
        Saved on this device. Voices come from your browser and operating system, so the list is
        different on each one. &ldquo;Online&rdquo; voices often sound the most natural
        (Chrome&apos;s Google voices, Edge&apos;s Natural voices).
      </p>
    </div>
  );
}
