/**
 * Launch QA: the checks a machine can run. Run with `pnpm qa` (starts its own static server).
 * Each test names the checklist item it covers (QA-xx), so a red test maps to a line in the QA plan.
 * Visual review against the design system and the real-phone pass stay human; see qa/README.md.
 */
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';

const pages = [
  'index', 'services-terminal', 'services-road', 'carriers', 'track', 'watchtower',
  'proof-of-delivery', 'quote', 'about', 'privacy', 'terms',
];

/** Copy and scene rules K has set. A match anywhere in visible text or alt text fails. */
const bannedCopy: { rule: string; pattern: RegExp }[] = [
  { rule: 'No dark or night in copy (the look is a shader)', pattern: /\b(night|dark)\b/i },
  { rule: '"Most efficient in Africa" is internal only', pattern: /most efficient/i },
  { rule: 'Retired line', pattern: /certainty\.\s*every trip/i },
  { rule: 'No surveillance wording', pattern: /live terminal data|we watch|surveil|spy/i },
  { rule: 'No gantry cranes in any scene', pattern: /gantr(y|ies)/i },
  { rule: 'Name the ports, not old terminal names', pattern: /\b(APMT|ENL Consortium|Five Star Logistics|PTML)\b/ },
];

async function visibleText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const alts = [...document.querySelectorAll('[alt],[aria-label]')]
      .map((e) => e.getAttribute('alt') || e.getAttribute('aria-label') || '');
    return `${document.body.innerText}\n${alts.join('\n')}`;
  });
}

for (const name of pages) {
  test.describe(name, () => {
    test.beforeEach(async ({ page }) => {
      await page.goto(`/${name}.html`);
      await page.waitForLoadState('domcontentloaded');
    });

    test('QA-A1 accessibility: no WCAG 2.1 AA violations', async ({ page }) => {
      // Check the settled page: mid-fade colours are not what anyone reads.
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.reload();
      await page.waitForTimeout(800);
      const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      const summary = result.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.length}x ${v.help}`);
      expect(summary, summary.join('\n')).toEqual([]);
    });

    test('QA-A2 every image and clip is described or hidden', async ({ page }) => {
      const bad = await page.evaluate(() => [
        ...[...document.querySelectorAll('img:not([alt])')].map((e) => `img ${e.getAttribute('src')}`),
        ...[...document.querySelectorAll('video')]
          .filter((v) => !v.getAttribute('aria-label') && v.getAttribute('aria-hidden') !== 'true')
          .map((v) => `video ${v.getAttribute('src')}`),
      ]);
      expect(bad).toEqual([]);
    });

    test('QA-P1 media has width and height (no layout jumps)', async ({ page }) => {
      const bad = await page.evaluate(() =>
        [...document.querySelectorAll('img, video')]
          .filter((e) => {
            const s = getComputedStyle(e);
            const sized = (e.getAttribute('width') && e.getAttribute('height')) || s.aspectRatio !== 'auto';
            return !sized && !(e as HTMLImageElement).src?.endsWith('.svg');
          })
          .map((e) => e.getAttribute('src')));
      expect(bad).toEqual([]);
    });

    test('QA-S1 search basics: title, description, canonical, one h1', async ({ page }) => {
      const meta = await page.evaluate(() => ({
        title: document.title,
        description: document.querySelector('meta[name="description"]')?.getAttribute('content') || '',
        canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href') || '',
        // Pages draw a laptop and a phone cut of the hero; the layout shows one, so count the visible h1.
        h1: [...document.querySelectorAll('h1')].filter((h) => h.getClientRects().length > 0).length,
        lang: document.documentElement.lang,
      }));
      expect.soft(meta.title.length, 'title 20-65 characters').toBeGreaterThanOrEqual(20);
      expect.soft(meta.title.length, 'title 20-65 characters').toBeLessThanOrEqual(65);
      expect.soft(meta.description.length, 'description 70-160 characters').toBeGreaterThanOrEqual(70);
      expect.soft(meta.description.length, 'description 70-160 characters').toBeLessThanOrEqual(160);
      expect.soft(meta.canonical, 'canonical URL on vpc.com.ng').toMatch(/^https:\/\/vpc\.com\.ng\//);
      expect.soft(meta.h1, 'exactly one h1').toBe(1);
      expect.soft(meta.lang).toBe('en');
    });

    test('QA-S2 sharing: Open Graph title, description and image', async ({ page }) => {
      const og = await page.evaluate(() =>
        Object.fromEntries(['og:title', 'og:description', 'og:image', 'og:url']
          .map((k) => [k, document.querySelector(`meta[property="${k}"]`)?.getAttribute('content') || ''])));
      for (const [k, v] of Object.entries(og)) expect.soft(v, k).not.toBe('');
    });

    test('QA-L1 every link on the page works', async ({ page, request }) => {
      const hrefs = await page.evaluate(() =>
        [...new Set([...document.querySelectorAll('a[href]')].map((a) => (a as HTMLAnchorElement).href))]);
      const broken: string[] = [];
      for (const href of hrefs) {
        const url = new URL(href);
        if (url.origin !== new URL(page.url()).origin) continue; // outside links: QA-L2 (manual list)
        const r = await request.get(url.pathname);
        if (r.status() >= 400) broken.push(`${r.status()} ${url.pathname}`);
        if (url.hash.length > 1 && url.pathname === new URL(page.url()).pathname) {
          const id = decodeURIComponent(url.hash.slice(1));
          if (!(await page.locator(`[id="${id}"]`).count())) broken.push(`missing anchor ${url.hash}`);
        }
      }
      expect(broken).toEqual([]);
    });

    test('QA-C1 copy follows the standing rules', async ({ page }) => {
      const text = await visibleText(page);
      const hits = bannedCopy.filter((b) => b.pattern.test(text)).map((b) => `${b.rule}: "${text.match(b.pattern)![0]}"`);
      expect(hits).toEqual([]);
    });

    test('QA-C2 no redundant label next to an icon button', async ({ page }) => {
      const bad = await page.evaluate(() =>
        [...document.querySelectorAll('button, a')]
          .filter((e) => e.querySelector('svg, img') && /^(copy|call|share|close)$/i.test((e as HTMLElement).innerText.trim()))
          .map((e) => (e as HTMLElement).innerText.trim()));
      expect(bad).toEqual([]);
    });
  });
}

test.describe('motion and data', () => {
  test.use({ reducedMotion: 'reduce' });
  for (const name of ['index', 'services-terminal', 'services-road', 'proof-of-delivery']) {
    test(`QA-M1 ${name}: reduced motion downloads no clips`, async ({ page }) => {
      const clips: string[] = [];
      page.on('response', (r) => { if (/\.(mp4|webm)(\?|$)/.test(r.url())) clips.push(r.url().split('/').pop()!); });
      await page.goto(`/${name}.html`);
      await page.waitForLoadState('load');
      await page.waitForTimeout(1500);
      expect(clips).toEqual([]);
    });
  }
});

test('QA-S3 sitemap lists every page and nothing else', async ({ request }) => {
  const xml = await (await request.get('/sitemap.xml')).text();
  const listed = [...xml.matchAll(/<loc>https:\/\/vpc\.com\.ng\/([^<]*)<\/loc>/g)].map((m) => m[1] || 'index');
  expect(listed.sort()).toEqual([...pages].sort());
});

test('QA-S4 answer engines: Home describes the company as structured data', async ({ page }) => {
  await page.goto('/index.html');
  const types = await page.evaluate(() =>
    [...document.querySelectorAll('script[type="application/ld+json"]')].flatMap((s) => {
      const j = JSON.parse(s.textContent || '{}');
      return [j['@type'], ...(j['@graph'] || []).map((g: { '@type': string }) => g['@type'])].flat();
    }));
  expect(types.some((t) => /Organization|LocalBusiness|MovingCompany/.test(t))).toBe(true);
});

test('QA-P3 every media file a page names exists', async ({ request }) => {
  const missing: string[] = [];
  for (const name of pages) {
    const html = readFileSync(`site/${name}.html`, 'utf8');
    for (const m of html.matchAll(/(?:data-src|data-av1|data-poster|srcset|src|href|url\()=?["']?((?:media|fonts|js)\/[^"' )]+)/g)) {
      if ((await request.get(`/${m[1]}`)).status() >= 400) missing.push(`${name}: ${m[1]}`);
    }
  }
  expect(missing).toEqual([]);
});

test('QA-P2 media files follow the naming rule and the manifest', async () => {
  // Shipped scene media lives in site/media/<scene>/<scene>-<cut>-v<N>.<ext>; see assets/scenes.json.
  const manifest = JSON.parse(readFileSync('assets/scenes.json', 'utf8'));
  for (const s of manifest.scenes) {
    expect(s.id).toMatch(/^[a-z0-9-]+$/);
    expect(Number.isInteger(s.version)).toBe(true);
    expect(s.alt, `${s.id} needs alt text`).toBeTruthy();
    expect(s.alt).not.toMatch(/gantr/i);
  }
});
