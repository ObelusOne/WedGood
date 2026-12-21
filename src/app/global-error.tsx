"use client";

import { useEffect } from "react";
import {
  THEME_SCRIPT,
  THEME_STORAGE_KEY,
  isGuestRoute,
  parseThemePreference,
} from "@/domain/display/theme";
import { errorReference } from "@/lib/error-reference";

/*
 * Replaces the root layout when it, or the theme script's own page, fails (RF-01A). It therefore
 * gets none of the app's CSS, fonts or tokens: the few rules below are inlined, with the same
 * colours as src/styles/tokens.css (canvas, ink, muted ink and the deep-rose action), as
 * light-dark() pairs. The saved theme is applied by the same script the root layout runs in the
 * head, which sets data-theme before first paint; when the page is instead rendered in the browser
 * after the layout failed, that script does not run, so an effect applies the same choice. Metadata is not supported here, so the title is a
 * React <title>. It never shows the error's message, only the reference digest.
 */
const STYLES = `
html{color-scheme:light dark}
html[data-theme="light"]{color-scheme:light}
html[data-theme="dark"]{color-scheme:dark}
body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:4rem 1.25rem;box-sizing:border-box;
  background:light-dark(#fbf9f6,#1c1917);color:light-dark(#1b1c1a,#f3ede6);
  font-family:system-ui,-apple-system,"Segoe UI",sans-serif;font-size:1.125rem;line-height:1.75rem}
main{max-width:36rem;width:100%}
h1{font-family:Georgia,"Times New Roman",serif;font-weight:400;font-size:1.75rem;line-height:2.25rem;margin:0 0 1rem;outline:none}
p{margin:0 0 1.5rem;color:light-dark(#524345,#c4b6b1)}
p.ref{font-size:.8125rem;line-height:1.25rem}
.row{display:flex;flex-wrap:wrap;gap:.75rem;margin-bottom:1.5rem}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:3rem;padding:.5rem 1.5rem;border-radius:.5rem;
  font:600 .875rem/1.25rem system-ui,sans-serif;letter-spacing:.02em;cursor:pointer;text-decoration:none;box-sizing:border-box}
.btn.primary{border:1px solid transparent;background:light-dark(#8b4b58,#efbdc7);color:light-dark(#fff,#3d1520)}
.btn.outline{border:1px solid light-dark(#8b4b58,#efbdc7);background:transparent;color:light-dark(#8b4b58,#efbdc7)}
.btn:focus-visible{outline:2px solid light-dark(#8b4b58,#efbdc7);outline-offset:2px}
@media (min-width:768px){h1{font-size:2.25rem;line-height:2.75rem}}
`;

export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const reference = errorReference(error);
  useEffect(() => {
    // Guest routes keep the light default, as the head script does.
    if (isGuestRoute(window.location.pathname)) return;
    let saved: string | null = null;
    try {
      saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    } catch {
      // Storage can be blocked; fall back to the device setting.
    }
    document.documentElement.setAttribute("data-theme", parseThemePreference(saved));
  }, []);
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Something went wrong · Wedding Workspace</title>
        <style dangerouslySetInnerHTML={{ __html: STYLES }} />
        <script
          type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }}
        />
      </head>
      <body>
        <main id="main" data-testid="global-error">
          <h1>Something went wrong on our side</h1>
          <p>The page couldn&rsquo;t be shown. Try again, or return to the start.</p>
          <div className="row">
            <button type="button" className="btn primary" onClick={() => retry()}>
              Try again
            </button>
            {/* A plain link: the app's router may be what failed. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/" className="btn outline">
              Return home
            </a>
          </div>
          {reference && (
            <p className="ref">
              Reference code: <strong>{reference}</strong>
            </p>
          )}
        </main>
      </body>
    </html>
  );
}
