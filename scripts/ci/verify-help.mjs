import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {chromium} from 'playwright';

const base = new URL(process.argv[2]);
const {image} = JSON.parse(readFileSync('public/msdos4/manifest.json', 'utf8'));
const browser = await chromium.launch({executablePath: process.env.CHROMIUM, headless: true});
try {
  const page = await browser.newPage({viewport: {width: 390, height: 844}, hasTouch: true});
  await page.goto(new URL('help.html?lang=ja', base).href);
  for (const language of ['ja', 'en']) {
    await page.locator(`body[data-lang="${language}"] h1.lang-${language}`).waitFor();
    const desktop = page.locator(`.lang-${language} img[src="./help/kgui32${language === 'ja' ? '' : '-en'}.png"]`);
    await desktop.waitFor();
    await desktop.evaluate(async (/** @type {HTMLImageElement} */ image) => image.decode());
    const bounds = await desktop.boundingBox();
    assert.ok(bounds && bounds.width > 0 && bounds.x >= 0 && bounds.x + bounds.width <= 390);
    const link = page.locator(`.lang-${language} a[href*="msdos4-retrobasic-"]`);
    assert.equal(await link.count(), 1);
    const target = new URL(await link.getAttribute('href'), base);
    assert.equal(target.pathname, base.pathname);
    assert.equal(target.searchParams.get('lang'), language);
    assert.equal(target.searchParams.get('run'), '1');
    assert.equal(target.searchParams.get('fd1'), './msdos4/' + image);
    if (language === 'ja') await page.locator('#langToggleBtn').tap();
  }
} finally {
  await browser.close();
}
