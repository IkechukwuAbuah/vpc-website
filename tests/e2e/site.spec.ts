import { test, expect } from '@playwright/test';

const pages = [
  'index', 'services-terminal', 'services-road', 'carriers', 'track', 'watchtower',
  'proof-of-delivery', 'quote', 'about', 'privacy', 'terms',
];

for (const name of pages) {
  test(`${name} loads cleanly`, async ({ page }) => {
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('response', (r) => {
      if (r.status() >= 400 && r.url().startsWith('http://localhost')) problems.push(`${r.status()} ${r.url()}`);
    });
    await page.goto(`/${name}.html`);
    await page.waitForLoadState('networkidle');

    expect(problems).toEqual([]);
    await expect(page).toHaveTitle(/VirgoPoint Haulage/);
    await expect(page.locator('footer.vx-f')).toHaveCount(1);
    // One Get a quote on the page: the red button in the header.
    await expect(page.locator('header.snav a, header.zsnav a', { hasText: /^Get a quote$/ })).toHaveCount(1);

    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    const viewportWidth = page.viewportSize()!.width;
    expect(scrollWidth).toBeLessThanOrEqual(viewportWidth);

    // Standing rule: no small label directly above a page headline.
    const labelAboveH1 = await page.evaluate(() =>
      [...document.querySelectorAll('h1')].some((h) => h.previousElementSibling?.matches('.lbm, .ey6')),
    );
    expect(labelAboveH1).toBe(false);
  });
}

test('track hands off to WhatsApp, never shows made-up results', async ({ page }) => {
  await page.goto('/track.html');
  await page.fill('#q1', 'CMAU 482913 9');
  await page.click('#tf button[type=submit]');
  await expect(page.locator('#rq')).toHaveText('CMAU 482913 9');
  await expect(page.locator('#rwa')).toHaveAttribute('href', /wa\.me\/2349096673176\?text=Status%20for%20CMAU/);
  await expect(page.locator('text=Delivered')).toHaveCount(0);
});

test('transporter form writes the details into WhatsApp', async ({ page }) => {
  await page.goto('/carriers.html');
  const opened: string[] = [];
  await page.exposeFunction('captureOpen', (u: string) => opened.push(u));
  await page.evaluate(() => { window.open = ((u: string) => { (window as any).captureOpen(u); return {} as Window; }) as typeof window.open; });
  await page.fill('input[name=co]', 'Acme Haulage');
  await page.fill('input[name=n]', 'Ade');
  await page.fill('input[name=wa]', '+2348000000000');
  await page.fill('input[name=t]', '4');
  await page.click('#register button[type=submit]');
  await expect.poll(() => opened.length).toBe(1);
  expect(decodeURIComponent(opened[0])).toContain('Company');
  expect(decodeURIComponent(opened[0])).toContain('Acme Haulage');
});

test('Carriers is not listed as a service', async ({ page }) => {
  await page.goto('/index.html');
  await expect(page.locator('header a', { hasText: /^Carriers$/ })).toHaveCount(0);
  await expect(page.locator('.vx-sc h3')).toHaveText(['Terminal collection', 'Road haulage']);
});

test('WhatsApp opens in a new tab and the form page stays put', async ({ page, context }) => {
  await context.route('https://wa.me/**', (route) => route.fulfill({ status: 200, body: 'ok' }));
  await page.goto('/carriers.html');
  await page.fill('input[name=co]', 'Acme Haulage');
  await page.fill('input[name=n]', 'Ade');
  await page.fill('input[name=wa]', '+2348000000000');
  await page.fill('input[name=t]', '4');
  const popup = context.waitForEvent('page');
  await page.click('#register button[type=submit]');
  expect((await popup).url()).toContain('wa.me/2349096673176');
  await page.waitForTimeout(300);
  expect(page.url()).toContain('/carriers');
  await expect(page.locator('#register .ok2')).toBeVisible();
});

test('quote form has no map pin that the request cannot carry', async ({ page }) => {
  await page.goto('/quote.html');
  await expect(page.locator('[data-mapopen]:visible')).toHaveCount(0);
});

async function captureWA(page: import('@playwright/test').Page) {
  const opened: string[] = [];
  await page.exposeFunction('captureOpen', (u: string) => opened.push(u));
  await page.evaluate(() => { window.open = ((u: string) => { (window as any).captureOpen(u); return {} as Window; }) as typeof window.open; });
  return opened;
}

test('quote will not send until the required fields are filled', async ({ page }) => {
  await page.goto('/quote.html');
  const opened = await captureWA(page);
  const next = page.locator('[data-mnext]:visible, [data-msend]:visible').first();
  await next.click();
  await expect(page.locator('input[data-f=dest]:visible')).toHaveClass(/vx-miss/);
  await expect(page.locator('input[data-f=dest]:visible')).toBeFocused();
  await page.locator('input[data-f=dest]:visible').fill('Ikeja');
  await next.click();
  expect(opened.length).toBe(0);
  await page.locator('[data-msend]:visible').first().click();
  await expect(page.locator('input[data-f=name]:visible')).toHaveClass(/vx-miss/);
  expect(opened.length).toBe(0);
  await page.locator('input[data-f=name]:visible').fill('Ade');
  await page.locator('input[data-f=wa]:visible').fill('+234 800 000 0000');
  await page.locator('input[data-f=co]:visible').fill('Acme "Logistics" Ltd');
  await page.locator('[data-msend]:visible').first().click();
  await expect.poll(() => opened.length).toBe(1);
  const text = decodeURIComponent(opened[0]);
  expect(text).toContain('Deliver to: Ikeja');
  expect(text).toContain('Company: Acme "Logistics" Ltd');
  await page.locator('[data-medit]:visible').first().click();
  await expect(page.locator('input[data-f=co]:visible')).toHaveValue('Acme "Logistics" Ltd');
});

test('early-access request uses readable field names', async ({ page }) => {
  await page.goto('/watchtower.html');
  const opened = await captureWA(page);
  const f = page.locator('form[data-wa]');
  await f.locator('input[name=n]').fill('Ade');
  await f.locator('input[name=c]').fill('Acme');
  await f.locator('input[name=e]').fill('ade@acme.com');
  await f.locator('button[type=submit]').click();
  await expect.poll(() => opened.length).toBe(1);
  const text = decodeURIComponent(opened[0]);
  expect(text).toContain('Name: Ade');
  expect(text).toContain('Work email: ade@acme.com');
});

test('quote flags an unpicked date and keeps flags after a re-render', async ({ page }) => {
  await page.goto('/quote.html');
  const opened = await captureWA(page);
  await page.locator('select[data-f=when]:visible').selectOption('Pick a date');
  if (await page.evaluate('S.m.calOpen')) { await page.locator('[data-calopen]:visible').first().click(); }
  await page.locator('input[data-f=dest]:visible').fill('Ikeja');
  const next = page.locator('[data-mnext]:visible, [data-msend]:visible').first();
  await next.click();
  await expect(page.locator('[data-calopen]:visible').first()).toHaveClass(/vx-miss/);
  await page.locator('select[data-f=size]:visible').selectOption('20 ft');
  await expect(page.locator('[data-calopen]:visible').first()).toHaveClass(/vx-miss/);
  expect(opened.length).toBe(0);
});

test('quote explains how to attach a TDO in the receiving app', async ({ page }) => {
  await page.goto('/quote.html');
  await expect(page.getByText(/attach it in WhatsApp or email/)).toBeVisible();
  await expect(page.locator('input[type=file]')).toHaveCount(0);
});

test('editing or clearing the track box hides the old result immediately', async ({ page }) => {
  await page.goto('/track.html?q=CMAU4829139');
  await expect(page.locator('#res')).toBeVisible();
  await page.fill('#q1', 'NEW123');
  await expect(page.locator('#res')).toBeHidden();
  await page.locator('#tf button').click();
  await expect(page.locator('#rwa')).toHaveAttribute('href', /NEW123/);
  await page.fill('#q1', '');
  await expect(page.locator('#res')).toBeHidden();
});

for (const path of ['/watchtower.html', '/track.html?q=CMAU4829139']) {
  test(`full-screen map opens and closes by mouse and keyboard on ${path}`, async ({ page }) => {
    await page.goto(path);
    const open = page.locator('button.fsb[data-fs="1"]:visible').first();
    await open.scrollIntoViewIfNeeded();
    await open.click();
    const back = page.locator('button.fsb[data-fs="0"]:visible').first();
    await expect(back).toBeFocused();
    await back.click();
    await expect(page.locator('.fs')).toHaveCount(0);
    await expect(open).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(back).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('.fs')).toHaveCount(0);
  });
}

for (const name of ['services-road', 'services-terminal', 'proof-of-delivery']) {
  test(`${name}: the clip follows the layout when the screen size changes`, async ({ page }, info) => {
    test.skip(info.project.name !== 'laptop', 'one resize covers it');
    await page.goto(`/${name}.html`);
    await page.waitForLoadState('load');
    await page.setViewportSize({ width: 390, height: 844 });
    const shown = page.locator('video:visible').first();
    await expect(shown).toHaveAttribute('src', /media\//);
    await expect.poll(() => shown.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 10_000 }).toBeGreaterThan(0);
    // Only the shown cut downloads: the laptop cut stays loaded but nothing else.
    const loaded = await page.locator('video[src]').count();
    expect(loaded).toBeLessThanOrEqual(2);
  });
}

test('measurement: events queue locally, carry no personal data, and never load analytics off vpc.com.ng', async ({ page }) => {
  const outside: string[] = [];
  page.on('request', (r) => { if (/_vercel|insights/.test(r.url())) outside.push(r.url()); });
  await page.goto('/track.html');
  await page.fill('#q1', 'CMAU4829139');
  await page.locator('#tf button[type=submit], #tf button').first().click();
  await page.evaluate(() => { const a = document.createElement('a'); a.href = 'tel:+2349096673176'; document.body.append(a); a.click(); });
  const events = await page.evaluate(() => (window as any).vaq.map((a: any[]) => a[1]));
  const names = events.map((e: any) => e.name);
  expect(names).toContain('Track searched');
  expect(names).toContain('Contact tap');
  expect(JSON.stringify(events)).not.toContain('CMAU4829139');
  expect(outside).toEqual([]);
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  test('every shown scene still has its still image', async ({ page }) => {
    for (const name of ['index', 'services-road', 'services-terminal', 'proof-of-delivery', 'watchtower']) {
      await page.goto(`/${name}.html`);
      const blank = await page.evaluate(() => [...document.querySelectorAll('video[data-poster]')]
        .filter((v) => (v as HTMLElement).offsetParent !== null)
        .filter((v) => !getComputedStyle(v).backgroundImage.includes((v as HTMLVideoElement).dataset.poster!))
        .map((v) => (v as HTMLVideoElement).dataset.poster));
      expect(blank, name).toEqual([]);
    }
  });
});

test('rotating headlines keep one fixed name for screen readers', async ({ page }) => {
  for (const [name, label, initialText] of [
    ['services-road', "Know when it's en route and when it's close.", "Know when it's en route."],
    ['services-terminal', "Know when it's ready and when it's loaded.", "Know when it's ready."],
  ]) {
    await page.goto(`/${name}.html`);
    const h1 = page.locator('h1:visible').first();
    await expect(h1).toHaveAccessibleName(label);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.reload();
    await expect(h1).toHaveText(initialText);
    await expect(h1).toHaveAccessibleName(label);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
  }
});

test('homepage stops its clips when reduced motion is enabled and resumes afterward', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/index.html');
  const hero = page.locator('video[data-clip]:visible').first();
  await expect(hero).toHaveAttribute('src', /\.mp4$/);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('video[data-clip][src]')).toHaveCount(0);
  await page.locator('video[data-clip]:visible').last().scrollIntoViewIfNeeded();
  await expect(page.locator('video[data-clip][src]')).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(page.locator('video[data-clip]:visible').last()).toHaveAttribute('src', /\.mp4$/);
});

test('tracking references are absent from same-origin referrers', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  const script = page.waitForRequest((request) => request.url().endsWith('/js/measure.js'));
  await page.goto('/track.html?q=REFERENCE-FOR-QA');
  await expect(page.locator('#rq')).toHaveText('REFERENCE-FOR-QA');
  const request = await script;
  expect(await request.headerValue('referer')).toBe(new URL(request.url()).origin + '/');
  await expect(page.locator('#q1')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
});

test.describe('WhatsApp forms without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  test('transporter registration and early access offer a direct WhatsApp link', async ({ page }) => {
    for (const path of ['/carriers.html', '/watchtower.html']) {
      await page.goto(path);
      await expect(page.locator('form[data-wa]')).toBeHidden();
      await expect(page.getByRole('link', { name: /Contact us on WhatsApp to/ })).toHaveAttribute('href', /^https:\/\/wa\.me\//);
    }
  });
});

test('homepage transfers a tracking number without putting it in a request URL', async ({ page }) => {
  const urls: string[] = [];
  page.on('request', (request) => urls.push(request.url()));
  await page.goto('/index.html');
  await page.locator('#q0').fill('TRACK-CLIENT-ONLY');
  await page.locator('form.job button').click();
  await expect(page.locator('#rq')).toHaveText('TRACK-CLIENT-ONLY');
  expect(page.url()).not.toContain('TRACK-CLIENT-ONLY');
  expect(urls.some((url) => url.includes('TRACK-CLIENT-ONLY'))).toBe(false);
  expect(await page.evaluate(() => sessionStorage.getItem('vph.track.reference'))).toBeNull();
});

test('shipment scene loops stop and do not load another cut when reduced motion is enabled', async ({ page }) => {
  for (const path of ['/services-road.html', '/services-terminal.html', '/proof-of-delivery.html']) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(path);
    await expect(page.locator('video.mv:visible')).toHaveAttribute('src', /\.mp4$/);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(page.locator('video.mv[src]')).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('video.mv[src]')).toHaveCount(0);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect(page.locator('video.mv:visible')).toHaveAttribute('src', /-phone-v\d+\..*mp4$/);
  }
});

test('opening Track without a matching token cannot reuse an abandoned search', async ({ page }) => {
  await page.goto('/index.html');
  await page.evaluate(() => {
    sessionStorage.setItem('vph.track.reference', JSON.stringify({
      token: 'pending', reference: 'ABANDONED-SEARCH', expires: Date.now() + 120000,
    }));
  });
  await page.goto('/track.html#lookup=unmatched');
  await expect(page.locator('#q1')).toHaveValue('');
  await expect(page.locator('#res')).toBeHidden();
  expect(await page.evaluate(() => sessionStorage.getItem('vph.track.reference'))).toBeNull();
});
