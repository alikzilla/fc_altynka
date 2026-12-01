// Renders README brand images (hero + screens gallery) from artifacts/brand/*.png screenshots.
// Usage: pnpm brand:images (build, screenshots via shots.spec.ts, then this script). Output: docs/assets/.
import { chromium } from '@playwright/test';
import { readFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const shot = n => 'data:image/png;base64,' + readFileSync(`${root}/artifacts/brand/${n}.png`).toString('base64');
const font = 'data:font/woff2;base64,' + readFileSync(`${root}/apps/miniapp/node_modules/@fontsource-variable/onest/files/onest-cyrillic-wght-normal.woff2`).toString('base64');
const fontLat = 'data:font/woff2;base64,' + readFileSync(`${root}/apps/miniapp/node_modules/@fontsource-variable/onest/files/onest-latin-wght-normal.woff2`).toString('base64');
const logo = readFileSync(`${root}/apps/miniapp/public/football-logo.svg`, 'utf8');
const out = `${root}/docs/assets`;
mkdirSync(out, { recursive: true });

// iPhone 17 Pro geometry in points: k = 402 / 66.57 mm. Case 71.85 × 150.01 mm, screen 402 × 874 centred.
const k = 402 / 66.57, CW = 71.85 * k, CH = 150.01 * k, INSET = (CW - 402) / 2, TOP_SAFE = 874 - 818;
const btn = (side, c, len) => `<i class="btn ${side}" style="top:${(c - len / 2) * k}px;height:${len * k}px"></i>`;
const phone = (img, cls = '') => `
<div class="phone ${cls}">
  ${btn('l', 34.28, 6.9)}${btn('l', 48.43, 11.2)}${btn('l', 62.63, 11.2)}${btn('r', 55.53, 17.7)}
  <div class="case"><div class="screen"><img src="${shot(img)}"></div>
  <div class="island" style="left:${35.925 * k - 15.66 * k / 2}px;top:${7.99 * k - 6.07 * k / 2}px;width:${15.66 * k}px;height:${6.07 * k}px"></div></div>
</div>`;

const css = `
@font-face{font-family:Onest;src:url(${font}) format('woff2');unicode-range:U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116}
@font-face{font-family:Onest;src:url(${fontLat}) format('woff2')}
*{box-sizing:border-box;margin:0}
body{background:#08090B;color:#F2F1F8;font-family:Onest,system-ui,sans-serif;overflow:hidden}
.phone{position:absolute;width:${CW}px;height:${CH}px}
.case{position:absolute;inset:0;border-radius:76px;background:linear-gradient(145deg,#5a5560,#2a282e 30%,#1a191d 60%,#4a4650);padding:3px;box-shadow:0 60px 120px -30px rgba(0,0,0,.9),0 0 0 1px rgba(255,255,255,.06)}
.case::before{content:'';position:absolute;inset:3px;border-radius:73px;background:#000}
.screen{position:absolute;left:${INSET}px;top:${INSET}px;width:402px;height:874px;border-radius:60px;overflow:hidden;background:#08090B;padding-top:${TOP_SAFE}px}
.screen img{display:block;width:402px;height:818px}
.island{position:absolute;border-radius:999px;background:#000}
.btn{position:absolute;width:5px;background:linear-gradient(90deg,#3c3940,#6a6570,#3c3940);border-radius:2px}
.btn.l{left:-2.7px}.btn.r{right:-2.7px}
.glow{position:absolute;border-radius:50%;filter:blur(120px)}
.logo svg{width:100%;height:100%}
`;

async function render(page, html, file, w, h) {
  await page.setViewportSize({ width: w, height: h });
  await page.setContent(`<!doctype html><meta charset=utf-8><style>${css}</style><body style="width:${w}px;height:${h}px;position:relative">${html}</body>`);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => [...document.images].every(i => i.complete && i.naturalWidth > 0));
  await page.screenshot({ path: `${out}/${file}`, type: 'png' });
}

const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const page = await browser.newPage({ deviceScaleFactor: 2 });

// Hero 1600 × 900: wordmark left, three phones right.
const s = .78;
await render(page, `
<div class="glow" style="width:900px;height:700px;left:820px;top:120px;background:#3a1640;opacity:.75"></div>
<div class="glow" style="width:700px;height:600px;left:1150px;top:-200px;background:#14204f;opacity:.7"></div>
<div class="glow" style="width:520px;height:420px;left:-160px;top:620px;background:#2d1111;opacity:.8"></div>
<div style="position:absolute;left:110px;top:0;bottom:0;width:640px;display:flex;flex-direction:column;justify-content:center;gap:30px">
  <div style="display:flex;align-items:center;gap:20px"><div class="logo" style="width:76px;height:76px">${logo}</div>
    <div style="font-size:34px;font-weight:650;letter-spacing:-.01em">ФК Алтынка</div></div>
  <div style="font-size:66px;line-height:1.04;font-weight:650;letter-spacing:-.03em">Любительский футбол без&nbsp;хаоса в&nbsp;чате</div>
  <div style="font-size:24px;line-height:1.45;color:#B9B5C8;max-width:560px">Telegram-бот и мини-апп: запись на игру, равные составы, счёт и статистика, сбор денег через Kaspi и анонимные оценки после матча.</div>
  <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:6px">
    ${['Запись и резерв', 'Баланс команд', 'Таймер и счёт', 'Рейтинг игроков', 'Kaspi'].map(t => `<span style="font-size:18px;padding:10px 18px;border-radius:999px;background:#19191F;border:1px solid #2c2b33;color:#DED5F4">${t}</span>`).join('')}
  </div>
</div>
<div style="position:absolute;left:0;top:0;transform-origin:0 0">
  <div style="position:absolute;left:844px;top:178px;transform:scale(${s * .86});transform-origin:0 0;opacity:.92">${phone('teams').replace('class="phone "', 'class="phone" style="position:relative"')}</div>
  <div style="position:absolute;left:1274px;top:178px;transform:scale(${s * .86});transform-origin:0 0;opacity:.92">${phone('game').replace('class="phone "', 'class="phone" style="position:relative"')}</div>
  <div style="position:absolute;left:1035px;top:96px;transform:scale(${s});transform-origin:0 0">${phone('home').replace('class="phone "', 'class="phone" style="position:relative"')}</div>
</div>`, 'hero.png', 1600, 900);

// Gallery 2000 × 1100: five phones with captions.
const items = [['home', 'Главная', 'Ближайший матч, задачи и лента'], ['event', 'Сбор', 'Основа, резерв и друзья'], ['teams', 'Составы', 'Равные команды по рейтингу'], ['game', 'Игра', 'Таймер, счёт, голы и пасы'], ['ceremony', 'Награды', 'MVP и лучшие по позициям']];
const gs = .86, gw = CW * gs, gap = (2000 - 5 * gw) / 6;
await render(page, `
<div class="glow" style="width:1400px;height:600px;left:300px;top:300px;background:#2a1030;opacity:.6"></div>
${items.map(([img, t, d], i) => `
<div style="position:absolute;left:${gap + i * (gw + gap)}px;top:70px;width:${gw}px">
  <div style="position:relative;width:${gw}px;height:${CH * gs}px"><div style="transform:scale(${gs});transform-origin:0 0">${phone(img).replace('class="phone "', 'class="phone" style="position:relative"')}</div></div>
  <div style="text-align:center;margin-top:34px;font-size:30px;font-weight:650">${t}</div>
  <div style="text-align:center;margin-top:8px;font-size:20px;color:#A9A5B8">${d}</div>
</div>`).join('')}`, 'screens.png', 2000, 1000);

// Social preview 1280 × 640 (GitHub repo card).
await render(page, `
<div class="glow" style="width:800px;height:600px;left:640px;top:100px;background:#3a1640;opacity:.75"></div>
<div class="glow" style="width:500px;height:400px;left:-100px;top:-150px;background:#14204f;opacity:.7"></div>
<div style="position:absolute;left:80px;top:0;bottom:0;width:600px;display:flex;flex-direction:column;justify-content:center;gap:24px">
  <div style="display:flex;align-items:center;gap:16px"><div class="logo" style="width:64px;height:64px">${logo}</div><div style="font-size:30px;font-weight:650">ФК Алтынка</div></div>
  <div style="font-size:54px;line-height:1.05;font-weight:650;letter-spacing:-.03em">Любительский футбол без&nbsp;хаоса в&nbsp;чате</div>
  <div style="font-size:22px;color:#B9B5C8">Telegram-бот и мини-апп для сбора на игру</div>
</div>
<div style="position:absolute;left:800px;top:60px;transform:scale(.7);transform-origin:0 0">${phone('home').replace('class="phone "', 'class="phone" style="position:relative"')}</div>
`, 'social-preview.png', 1280, 640);

await browser.close();
console.log('written to', out);
