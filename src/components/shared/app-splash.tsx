/**
 * The installed app's launch animation. Plain server-rendered HTML and CSS (see `.app-splash` in
 * globals.css), so it paints before any JavaScript loads. Hidden unless the head script in
 * `src/lib/app-splash.ts` adds `splash-on` to <html>.
 */
export function AppSplash() {
  return (
    <div className="app-splash" aria-hidden="true">
      <div className="app-splash-stage">
        <span className="app-splash-glow" />
        <svg className="app-splash-logo" viewBox="0 0 32 32" width="96" height="96">
          <rect className="app-splash-tile" width="32" height="32" rx="9" />
          <path className="app-splash-tick" d="M9.5 15.5l4.2 4.2L22.5 10.8" pathLength={1} />
          <path className="app-splash-line" d="M8 24.5h16" pathLength={1} />
        </svg>
      </div>
      <p className="app-splash-name font-heading">WorkDesk</p>
      <span className="app-splash-bar">
        <span />
      </span>
    </div>
  );
}
