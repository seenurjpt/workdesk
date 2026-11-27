"use client";

import { useEffect, useRef, useState } from "react";

/**
 * The landing page's product video: muted, looping, no controls, smooth on any device.
 *
 * - H.264 only: hardware-decoded on practically every phone, tablet and computer, so playback
 *   never stutters (newer codecs are smaller but fall back to slow software decoding on older
 *   devices).
 * - Three sizes (480p / 720p / 1080p, no audio track). The smallest one that is still sharp for
 *   this screen is chosen from the player's width and pixel density, and 480p on Data Saver or
 *   a slow connection.
 * - Nothing downloads until the section is about to scroll into view (the poster image, 16 KB,
 *   shows meanwhile). It plays only while visible, so it costs no battery or CPU off screen.
 * - Reduced-motion users see the still poster instead.
 */

const SOURCES = [
  { width: 854, src: "/videos/showcase-480.mp4" },
  { width: 1280, src: "/videos/showcase-720.mp4" },
  { width: 1920, src: "/videos/showcase-1080.mp4" },
];
const POSTER = "/videos/showcase-poster.webp";

type Connection = { saveData?: boolean; effectiveType?: string };

function pickSource(playerWidth: number): string {
  const conn = (navigator as Navigator & { connection?: Connection }).connection;
  if (conn?.saveData || /(?:^|-)(?:2g|3g)$/.test(conn?.effectiveType ?? "")) {
    return SOURCES[0].src;
  }
  // Cap the pixel density at 2: beyond that the difference can't be seen in a moving video.
  const needed = playerWidth * Math.min(window.devicePixelRatio || 1, 2);
  return (SOURCES.find((s) => s.width >= needed * 0.9) ?? SOURCES[SOURCES.length - 1]).src;
}

export function ShowcaseVideo({ label }: { label: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    // Choose and start loading a little before the video scrolls into view.
    const near = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        setSrc(pickSource(video.clientWidth));
        near.disconnect();
      },
      { rootMargin: "400px 0px" },
    );
    // Play only while at least a quarter of it is on screen.
    const visible = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          void video.play().catch(() => {
            /* blocked (e.g. iOS Low Power Mode): the poster stays, which is fine */
          });
        } else video.pause();
      },
      { threshold: 0.25 },
    );
    near.observe(video);
    visible.observe(video);
    return () => {
      near.disconnect();
      visible.disconnect();
    };
  }, []);

  return (
    <video
      ref={ref}
      src={src ?? undefined}
      poster={POSTER}
      muted
      loop
      playsInline
      preload={src ? "auto" : "none"}
      disablePictureInPicture
      disableRemotePlayback
      // Once loaded, start right away if it is already on screen.
      onCanPlay={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        if (rect.top < window.innerHeight && rect.bottom > 0)
          void e.currentTarget.play().catch(() => {});
      }}
      aria-label={label}
      className="block aspect-video h-auto w-full bg-[#eafbe3] object-cover"
    />
  );
}
