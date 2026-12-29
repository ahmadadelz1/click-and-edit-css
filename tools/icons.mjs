// Draws the icon once and saves it at every size: node tools/icons.mjs
import { launch } from './chrome.mjs';
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <path d="M10 1.8 16 8l6-6.2" fill="none" stroke="#1c1d1f" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
  <rect x="1.5" y="7" width="29" height="23.5" rx="6" fill="#d9391f"/>
  <rect x="5" y="10.5" width="22" height="16.5" rx="3.2" fill="#fff6ea"/>
  <path d="M12.6 14.2c-2 0-1.3 2.2-1.6 3.4-.2.8-.8 1.1-1.6 1.1.8 0 1.4.4 1.6 1.2.3 1.2-.4 3.400 1.600 3.400M19.400 14.200c2 0 1.300 2.200 1.600 3.400.2.800.800 1.100 1.600 1.100-.8 0-1.400.4-1.600 1.200-.3 1.200.4 3.400-1.600 3.400" fill="none" stroke="#1c1d1f" stroke-width="2.300" stroke-linecap="round"/>
</svg>`;
const browser = await launch();
const page = await browser.newPage();
for (const size of [16, 32, 48, 128]) {
  await page.setViewport({ width: size, height: size });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  await page.screenshot({ path: `${import.meta.dirname}/../extension/icons/${size}.png`, omitBackground: true });
}
await browser.close();
