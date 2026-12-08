// 앱 아이콘 만들기: public/icons/icon-source.svg → PNG 여러 크기 + favicon.svg
// 실행: node scripts/make-icons.mjs (Playwright Chromium으로 그린다)
import { chromium } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';

const dir = 'public/icons';
const src = readFileSync(`${dir}/icon-source.svg`, 'utf8');
const inner = src.replace(/^[\s\S]*?<rect[^>]*\/>/, '').replace(/<\/svg>\s*$/, '');
const svg = (body, bg) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">${bg}${body}</svg>`;

const full = svg(inner, '<rect width="1024" height="1024" fill="#0c0d0f"/>'); // iOS가 모서리를 깎는다
const rounded = svg(inner, '<rect width="1024" height="1024" rx="230" fill="#0c0d0f"/>'); // 브라우저 탭·안드로이드 any
// maskable: 가운데 지름 80% 원 안에 다 들어오게 줄인다
const maskable = svg(`<g transform="translate(512 512) scale(.74) translate(-512 -512)">${inner}</g>`, '<rect width="1024" height="1024" fill="#0c0d0f"/>');

const out = [
  ['apple-touch-icon.png', full, 180],
  ['icon-192.png', rounded, 192],
  ['icon-512.png', rounded, 512],
  ['maskable-512.png', maskable, 512],
];
const b = await chromium.launch();
const p = await b.newPage();
for (const [name, s, size] of out) {
  await p.setViewportSize({ width: size, height: size });
  await p.setContent(`<style>html,body{margin:0;background:transparent}</style><img src="data:image/svg+xml;base64,${Buffer.from(s).toString('base64')}" width="${size}" height="${size}">`);
  await p.locator('img').evaluate((i) => i.decode());
  writeFileSync(`${dir}/${name}`, await p.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } }));
}
await b.close();
writeFileSync(`${dir}/favicon.svg`, rounded);
console.log('아이콘 완료');
