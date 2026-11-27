"use client";

import { useMemo } from "react";
import { useRouter } from "next/navigation";
import { startNavigation } from "@/lib/busy";

/**
 * `useRouter()` whose `push` switches the top loader on straight away, so a page change started
 * from code (after creating a note, from search, voice or a shortcut) gives the same instant
 * feedback as clicking a link. `replace` is left alone: it is used for small URL updates (search
 * boxes, filters) where a loading bar on every keystroke would be noise.
 */
export function useAppRouter(): ReturnType<typeof useRouter> {
  const router = useRouter();
  return useMemo(
    () => ({
      ...router,
      push: (href, options) => {
        startNavigation(href);
        router.push(href, options);
      },
    }),
    [router],
  );
}
