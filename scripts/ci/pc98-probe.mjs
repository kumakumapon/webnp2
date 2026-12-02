// The comparison driver supplies a private HTTP origin, a disposable FD and a deadline.
import {writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';
const [url, output, deadline] = process.argv.slice(2);
const browser = await chromium.launch({executablePath:process.env.CHROMIUM});
try {
  const page = await browser.newPage();
  await page.goto(url, {waitUntil:'domcontentloaded'});
  await page.waitForFunction(() => {
    const np2 = globalThis['np2debug']?.np2;
    return np2?.isBooted() && np2.getScreenText().lines.some(line => line.trim() === 'PC98-PROBE-DONE');
  }, null, {timeout:Number(deadline)*1000, polling:100});
  const disk = await page.evaluate(() => globalThis['np2debug'].np2.exportDiskBase64('fd1'));
  await writeFile(output,Buffer.from(disk.base64,'base64'));
} finally { await browser.close(); }
