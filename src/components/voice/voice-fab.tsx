"use client";

import { usePathname } from "next/navigation";
import { AudioLines } from "lucide-react";
import { useFocus } from "@/components/focus/focus-provider";
import { useVoiceAssistant } from "@/components/voice/voice-assistant";
import { useSpeechSupported } from "@/hooks/use-speech-input";
import { ASSISTANT_NAME } from "@/lib/voice-commands";
import { cn } from "@/lib/utils";

/**
 * The floating button that opens the voice assistant (it used to live in the top bar).
 *
 * Desktop: bottom-right corner, where the panel itself opens, so it steps aside while the panel
 * is open. Phones: stacked just above the quick-add "+" button (`layout/mobile-nav.tsx`), and
 * lifted with it while the focus timer dock is showing. On note pages there is no "+", so it
 * takes that slot instead.
 */
export function VoiceFab() {
  const voice = useVoiceAssistant();
  const supported = useSpeechSupported();
  const pathname = usePathname();
  const { timer } = useFocus();
  if (!supported) return null;

  const hasQuickAdd = !pathname.startsWith("/notes/");
  // Phone offsets, measured from the "+" button: 5.25rem (9.5rem with the timer dock) + its 3.5rem
  // height + a 0.75rem gap.
  const phoneBottom = hasQuickAdd
    ? timer
      ? "bottom-[calc(13.75rem+env(safe-area-inset-bottom))]"
      : "bottom-[calc(9.5rem+env(safe-area-inset-bottom))]"
    : timer
      ? "bottom-[calc(9.5rem+env(safe-area-inset-bottom))]"
      : "bottom-[calc(5.25rem+env(safe-area-inset-bottom))]";

  return (
    <button
      type="button"
      onClick={voice.isOpen ? voice.close : voice.open}
      aria-label={`Talk to ${ASSISTANT_NAME}, your voice assistant (M)`}
      aria-expanded={voice.isOpen}
      title={`${ASSISTANT_NAME} (M): say “open notes” or “what’s on my plate today?”`}
      // The panel's click-outside handler leaves this alone (it toggles the panel itself).
      data-voice-trigger=""
      tabIndex={voice.isOpen ? -1 : 0}
      className={cn(
        "voice-fab focus-visible:outline-ring fixed z-40 grid cursor-pointer place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-4 print:hidden",
        // Centred over the 3.5rem "+" button on phones; same 3.5rem in the desktop corner.
        "right-5 size-12 md:right-6 md:bottom-6 md:size-14",
        phoneBottom,
        voice.isOpen && "pointer-events-none scale-75 opacity-0",
      )}
    >
      <AudioLines className="size-5 md:size-6" aria-hidden />
    </button>
  );
}
