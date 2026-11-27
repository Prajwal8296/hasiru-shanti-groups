import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const routes = ['/', '/cooperative/', '/trust/governance/', '/privacy/', '/contact/'];

test('320px no horizontal scroll', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  for (const route of routes) {
    await page.goto(route);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    expect(overflow, `${route} has no horizontal overflow at 320px`).toBe(false);
  }
});

test('axe zero serious or critical violations', async ({ page }) => {
  for (const route of routes) {
    await page.goto(route);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(serious.map((v) => `${v.id}: ${v.nodes.length}`), `${route} a11y`).toEqual([]);
  }
});

test('JSON-LD Organization has three subOrganization entries', async ({ page }) => {
  await page.goto('/');
  const json = await page.locator('script[type="application/ld+json"]').first().textContent();
  expect(json).toBeTruthy();
  const data = JSON.parse(json as string);
  expect(data['@type']).toBe('Organization');
  expect(data.subOrganization).toHaveLength(3);
});

test('Core Web Vitals stay within thresholds', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__cwv = { lcp: 0, cls: 0, inp: 0 };
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        (window as any).__cwv.lcp = entry.startTime;
      }
    }).observe({ type: 'largest-contentful-paint', buffered: true });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (!(entry as any).hadRecentInput) (window as any).__cwv.cls += (entry as any).value;
      }
    }).observe({ type: 'layout-shift', buffered: true });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        (window as any).__cwv.inp = Math.max((window as any).__cwv.inp, (entry as any).duration || 0);
      }
    }).observe({ type: 'event', buffered: true, durationThreshold: 16 } as PerformanceObserverInit);
  });
  await page.goto('/');
  await page.waitForTimeout(1000);
  const cwv = await page.evaluate(() => (window as any).__cwv);
  expect(cwv.lcp).toBeLessThanOrEqual(2500);
  expect(cwv.cls).toBeLessThanOrEqual(0.1);
  expect(cwv.inp).toBeLessThanOrEqual(200);
});
