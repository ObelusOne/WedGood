import type { Page } from "@playwright/test";

/**
 * Tabs through the page and returns every stop whose centre lies under the shell's masthead or
 * phone bar, or under a pinned Save bar (WCAG 2.4.11, focus not obscured).
 */
export async function focusHiddenUnderChrome(page: Page, stops = 40): Promise<string[]> {
  const hidden: string[] = [];
  for (let i = 0; i < stops; i++) {
    await page.keyboard.press("Tab");
    const under = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      // A control inside the chrome or the bar is never hidden by it.
      if (el.closest("[data-shell-chrome], [data-sticky-bar]")) return null;
      const box = el.getBoundingClientRect();
      if (box.width < 1 || box.height < 1) return null;
      const x = Math.min(Math.max(box.left + box.width / 2, 0), innerWidth - 1);
      const y = Math.min(Math.max(box.top + box.height / 2, 0), innerHeight - 1);
      const top = document.elementFromPoint(x, y);
      if (!top?.closest("[data-shell-chrome], [data-sticky-bar]")) return null;
      return `${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40)}"`;
    });
    if (under) hidden.push(under);
  }
  return hidden;
}
