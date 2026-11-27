"use client";

import { useState, type ComponentProps } from "react";
import Link from "next/link";

/**
 * A link that loads the whole destination page in the background as soon as the person shows
 * intent (pointer over it, finger down, or keyboard focus). By the time the click lands the page
 * is usually ready, so it opens almost instantly.
 *
 * Plain links only prefetch the loading skeleton of a dynamic page; prefetching every visible
 * note in full would cost a server render per note, so this waits for intent instead.
 * (Prefetching only runs in production builds, not in `next dev`.)
 */
export function IntentLink({
  onMouseEnter,
  onTouchStart,
  onFocus,
  ...props
}: ComponentProps<typeof Link>) {
  const [warm, setWarm] = useState(false);
  return (
    <Link
      {...props}
      prefetch={warm ? true : null}
      onMouseEnter={(e) => {
        setWarm(true);
        onMouseEnter?.(e);
      }}
      onTouchStart={(e) => {
        setWarm(true);
        onTouchStart?.(e);
      }}
      onFocus={(e) => {
        setWarm(true);
        onFocus?.(e);
      }}
    />
  );
}
