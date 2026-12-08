/**
 * Launch QA: the checks a machine can run. Run with `pnpm qa` (starts its own static server).
 * Each test names the checklist item it covers (QA-xx), so a red test maps to a line in the QA plan.
 * Visual review against the design system and the real-phone pass stay human; see qa/README.md.
 */
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync, readdirSync } from 'node:fs';
import { posix } from 'node:path';

const pages = [
  'index', 'services-terminal', 'services-road', 'carriers', 'track', 'watchtower',
  'proof-of-delivery', 'quote', 'about', 'privacy', 'terms',
];

test('legacy Signature Studio paths redirect to staff sign-in', async ({ request }) => {
  for (const path of ['/signature', '/signature.html']) {
    const response = await request.get(path + '?brand=haulage', { maxRedirects: 0 });
    expect(response.status(), path).toBe(307);
    expect(response.headers().location, path).toBe('https://sign.vpc.com.ng/?brand=haulage');
  }
});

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
      const documents = new Map<string, { status: number; anchors: string[] }>();
      for (const href of hrefs) {
        const url = new URL(href);
        if (url.origin !== new URL(page.url()).origin) continue; // outside links: QA-L2 (manual list)
        const key = url.pathname + url.search;
        let target = documents.get(key);
        if (!target) {
          const r = await request.get(key);
          const anchors = r.ok() && r.headers()['content-type']?.includes('text/html') ?
            await page.evaluate((html) => {
              const doc = new DOMParser().parseFromString(html, 'text/html');
              return [...doc.querySelectorAll('[id],a[name]')].flatMap((node) =>
                [node.id, node.getAttribute('name') || ''].filter(Boolean));
            }, await r.text()) : [];
          target = { status: r.status(), anchors };
          documents.set(key, target);
        }
        if (target.status >= 400) {
          broken.push(`${target.status} ${key}`);
        } else if (url.hash.length > 1 && !target.anchors.includes(decodeURIComponent(url.hash.slice(1)))) {
          broken.push(`missing anchor ${key}${url.hash}`);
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

const sourceFiles = readdirSync('site', { recursive: true, encoding: 'utf8' })
  .filter((file) => /\.(html|css|js)$/.test(file) && file !== 'signature.html'); // Studio exports its own image files.
const hostAssets = new Set(['/_vercel/insights/script.js', '/_vercel/speed-insights/script.js']);
const assetOrigins = new Set(['https://vpc.com.ng', 'https://www.vpc.com.ng']);
const assetRefs = /(?:["']|url\(\s*)([^"'`()\s]+\.(?:mp4|webm|avif|webp|jpe?g|png|svg|woff2?|css|js))(?:[?#][^"'`()\s]*)?(?=["',)\s])/gi;

function localAssets(source: string): string[] {
  const text = readFileSync(`site/${source}`, 'utf8');
  const code = source.endsWith('.js') ? text.replace(/^\s*\/\*[\s\S]*?\*\//, '') : text;
  return [...code.matchAll(assetRefs)].flatMap(([, raw]) => {
    // Classic scripts use paths relative to the page, while CSS uses the stylesheet location.
    const url = new URL(raw, `https://vpc.com.ng/${source.endsWith('.js') ? '' : source}`);
    return assetOrigins.has(url.origin) && !hostAssets.has(url.pathname) ? [decodeURIComponent(url.pathname)] : [];
  });
}

test('QA-P3 every locally hosted asset referenced from HTML, CSS or JavaScript exists', async ({ request }) => {
  const paths = new Map<string, string>();
  for (const source of sourceFiles) {
    for (const path of localAssets(source)) paths.set(path, source);
  }
  const missing = await Promise.all([...paths].map(async ([path, source]) => {
    const r = await request.head(path);
    const asset = r.ok() && !r.headers()['content-type']?.includes('text/html');
    return asset ? null : `${source}: ${path} (${r.status()})`;
  }));
  expect(missing.filter(Boolean)).toEqual([]);
});

test('QA-P2 actual scene files match their declared cuts, versions and duration', async ({ page }) => {
  const manifest = JSON.parse(readFileSync('assets/scenes.json', 'utf8'));
  const refs = new Set(sourceFiles.flatMap(localAssets));
  const expected = new Set<string>();
  const clips: { path: string; width: number; height: number; seconds: number }[] = [];
  for (const scene of manifest.scenes) {
    expect(scene.id).toMatch(/^[a-z0-9-]+$/);
    expect(Number.isInteger(scene.version)).toBe(true);
    expect(scene.alt, `${scene.id} needs alt text`).toBeTruthy();
    expect(scene.alt).not.toMatch(/gantr/i);
    const report = JSON.parse(readFileSync(`site/media/${scene.id}/${scene.id}-v${scene.version}.report.json`, 'utf8'));
    for (const [name, cut] of Object.entries<{ width: number; height: number; stillOnly?: boolean }>(scene.cuts)) {
      const stem = `${scene.id}-${name}-v${scene.version}`;
      const extensions = cut.stillOnly ? ['avif', 'webp', 'jpg'] : ['avif', 'webp', 'jpg', 'h264.mp4'];
      if (!cut.stillOnly && !report.cuts[name].av1?.dropped) extensions.push('av1.mp4');
      for (const extension of extensions) {
        const path = `/media/${scene.id}/${stem}.${extension}`;
        expected.add(path);
        expect(readFileSync(`site${path}`).byteLength, path).toBeGreaterThan(0);
        if (extension.endsWith('.mp4')) clips.push({ path, width: cut.width, height: cut.height, seconds: scene.seconds });
      }
    }
  }

  const ids = new Set<string>(manifest.scenes.map((scene: { id: string }) => scene.id));
  for (const ref of refs) {
    if (!ref.startsWith('/media/') || !ids.has(posix.dirname(ref).split('/').at(-1)!)) continue;
    expect(expected.has(ref), `scene reference ${ref} must use its declared cut and revision`).toBe(true);
  }

  await page.goto('/index.html');
  const metadata = await page.evaluate((paths) => Promise.all(paths.map((path) => new Promise<{
    width: number; height: number; seconds: number;
  }>((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.onloadedmetadata = () => {
      resolve({ width: video.videoWidth, height: video.videoHeight, seconds: video.duration });
      video.removeAttribute('src');
      video.load();
    };
    video.onerror = () => reject(new Error(`Unreadable clip ${path}`));
    video.src = path;
  }))), clips.map((clip) => clip.path));
  for (const [index, clip] of clips.entries()) {
    const actual = metadata[index];
    expect(actual.width, clip.path).toBe(clip.width);
    expect(actual.height, clip.path).toBe(clip.height);
    expect(actual.seconds, clip.path).toBeCloseTo(clip.seconds, 2);
  }
});
