/** sessionStorage key: set once the launch animation has played in this app window. */
export const SPLASH_KEY = "workdesk:splash";

/** The animation always plays this long, so it never cuts off half drawn. */
export const SPLASH_MIN_MS = 1200;
/** Never keep the app hidden longer than this, even if the page is slow to finish loading. */
export const SPLASH_MAX_MS = 4500;

/**
 * Runs in <head> before first paint (inlined by the root layout on the server).
 * Shows the launch animation only in the installed app (standalone window), once per launch:
 * `splash-on` reveals it, `splash-out` fades it away once the page has loaded.
 * Only classes on <html> change, so React's hydration of <body> is untouched.
 */
export const SPLASH_INIT_SCRIPT = `try{var r=document.documentElement;var s=matchMedia("(display-mode: standalone)").matches||navigator.standalone===true;if(s&&!sessionStorage.getItem("${SPLASH_KEY}")){sessionStorage.setItem("${SPLASH_KEY}","1");r.classList.add("splash-on");var t0=Date.now(),done=false;var out=function(){if(done)return;done=true;r.classList.add("splash-out");setTimeout(function(){r.classList.remove("splash-on","splash-out")},500)};var ready=function(){setTimeout(out,Math.max(0,${SPLASH_MIN_MS}-(Date.now()-t0)))};if(document.readyState==="complete")ready();else addEventListener("load",ready);setTimeout(out,${SPLASH_MAX_MS})}}catch(e){}`;
