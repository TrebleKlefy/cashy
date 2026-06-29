/**
 * getToken.js — refresh the API bearer token into token.json.
 * Only needed if the API starts returning 500/401 (token rotated).
 * Reuses puppeteer-extra + stealth (resolves from this folder or the parent project).
 */
let puppeteer, StealthPlugin;
try {
  puppeteer = require('puppeteer-extra');
  StealthPlugin = require('puppeteer-extra-plugin-stealth');
} catch (e) {
  console.error('puppeteer-extra not found. Install it here (npm i puppeteer-extra puppeteer-extra-plugin-stealth puppeteer) or run from the parent project.');
  process.exit(1);
}
const fs = require('fs');
puppeteer.use(StealthPlugin());

(async () => {
  const browser = await puppeteer.launch({ headless: false, timeout: 0, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.goto('https://supremeventures.com/past-results/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(10000);
  await page.waitForFunction(() => typeof plugin_params !== 'undefined' && plugin_params.ivr_api_key, { timeout: 60000 });
  const p = await page.evaluate(() => ({ url: plugin_params.ivr_api_url, key: plugin_params.ivr_api_key }));
  fs.writeFileSync(require('path').join(__dirname, 'token.json'), JSON.stringify(p, null, 2));
  console.log('Saved token.json (key …' + p.key.slice(-6) + ')');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
