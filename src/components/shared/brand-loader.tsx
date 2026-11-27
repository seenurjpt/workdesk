import { cn } from "@/lib/utils";

/**
 * WorkDesk's own spinner: the logo tile breathes while its tick draws itself, rubs out and
 * draws again, and the underline sweeps beneath it. Pure CSS (`.brand-loader` in globals.css),
 * so it works in server components and costs no JavaScript.
 */
export function BrandLoader({
  size = 40,
  label,
  className,
}: {
  size?: number;
  /** Visible text beside the mark. Screen readers always hear "Loading". */
  label?: string;
  className?: string;
}) {
  return (
    <span role="status" className={cn("inline-flex items-center gap-2.5", className)}>
      <svg
        className="brand-loader"
        viewBox="0 0 32 32"
        width={size}
        height={size}
        aria-hidden="true"
      >
        <rect className="brand-loader-tile" width="32" height="32" rx="9" />
        <path className="brand-loader-tick" d="M9.5 15.5l4.2 4.2L22.5 10.8" pathLength={1} />
        <path className="brand-loader-line" d="M8 24.5h16" pathLength={1} />
      </svg>
      {label ? (
        <span className="text-body-sm text-muted-strong font-semibold">{label}</span>
      ) : (
        <span className="sr-only">Loading</span>
      )}
    </span>
  );
}
