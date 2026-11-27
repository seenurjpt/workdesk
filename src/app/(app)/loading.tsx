import { BrandLoader } from "@/components/shared/brand-loader";

/** Shown the instant any page in the app is opened, until its content arrives. */
export default function Loading() {
  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-8 md:px-8" aria-busy="true">
      <div className="mb-8 flex items-center justify-between gap-4">
        <div className="bg-surface-soft h-10 w-48 animate-pulse rounded-xl" />
        <BrandLoader size={32} />
      </div>
      {Array.from({ length: 6 }).map((_, i) => (
        <div
          key={i}
          className="bg-surface-soft mb-3 h-12 animate-pulse rounded-xl"
          style={{ animationDelay: `${i * 80}ms` }}
        />
      ))}
    </div>
  );
}
