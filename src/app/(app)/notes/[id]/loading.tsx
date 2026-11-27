import { BrandLoader } from "@/components/shared/brand-loader";

/** Shown the instant a note is opened, shaped like the note page so nothing jumps when it lands. */
export default function NoteLoading() {
  return (
    <div
      className="mx-auto grid w-full max-w-[1200px] grid-cols-[minmax(0,1fr)] gap-8 px-4 py-6 md:px-8 lg:grid-cols-[minmax(0,1fr)_320px]"
      aria-busy="true"
    >
      <div className="min-w-0">
        <div className="mb-4 flex items-center gap-2">
          <div className="bg-surface-soft h-8 w-24 animate-pulse rounded-full" />
          <div className="ml-auto flex gap-1">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="bg-surface-soft size-8 animate-pulse rounded-full" />
            ))}
          </div>
        </div>
        <div className="bg-surface-soft mb-3 h-11 w-2/3 animate-pulse rounded-xl" />
        <div className="bg-surface-soft mb-8 h-5 w-40 animate-pulse rounded-lg" />
        <div className="flex justify-center py-6">
          <BrandLoader size={44} label="Opening note…" />
        </div>
        {[92, 100, 84, 96, 60].map((w, i) => (
          <div
            key={i}
            className="bg-surface-soft mb-3 h-4 animate-pulse rounded-md"
            style={{ width: `${w}%` }}
          />
        ))}
      </div>
      <div className="hidden space-y-3 lg:block">
        <div className="bg-surface-soft h-40 animate-pulse rounded-3xl" />
        <div className="bg-surface-soft h-28 animate-pulse rounded-3xl" />
      </div>
    </div>
  );
}
