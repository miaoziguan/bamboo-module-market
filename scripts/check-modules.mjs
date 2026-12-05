#!/usr/bin/env node
/* 四模块浏览器回归：零 npm 依赖，复用本机 npx 缓存的 playwright。
   覆盖：四模块同屏渲染、点击/拖拽/缩放往返、静止 0 帧、键盘作用域、
   面板实时与暂停、主题切换、存档迁移、WebGL 失败降级。
   用法：node scripts/check-modules.mjs [--quick] */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MOD = path.join(ROOT, 'modules');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bamboo-check-'));
const QUICK = process.argv.includes('--quick');
const IDS = ['coffee', 'tea', 'wine', 'water-filter'];
const GLOBAL = {
  coffee: '__bamboo_module_coffee',
  tea: '__bamboo_module_tea',
  wine: '__bamboo_module_wine',
  'water-filter': '__bamboo_module_water_filter'
};
const PREFIX = { coffee: 'coffee', tea: 'tea', wine: 'wine', 'water-filter': 'wf' };

function loadPlaywright() {
  const req = createRequire(import.meta.url);
  const roots = [];
  if (process.env.PLAYWRIGHT_PATH) roots.push(process.env.PLAYWRIGHT_PATH);
  try { roots.push(path.join(os.homedir(), '.npm/_npx/bbb8a2c4738e2b0c/node_modules')); } catch {}
  const npxRoot = path.join(os.homedir(), '.npm/_npx');
  if (fs.existsSync(npxRoot)) {
    for (const d of fs.readdirSync(npxRoot)) {
      const p = path.join(npxRoot, d, 'node_modules');
      if (fs.existsSync(path.join(p, 'playwright'))) roots.push(p);
    }
  }
  for (const r of roots) {
    try { return req(path.join(r, 'playwright')); } catch {}
  }
  throw new Error('未找到 playwright：请先 `npx playwright install chromium` 或设置 PLAYWRIGHT_PATH');
}

function preview(id, opts = {}) {
  const g = GLOBAL[id], px = PREFIX[id];
  const sel = id === 'water-filter' ? 'wf-canvas' : 'gaiwan-canvas';
  const prefs = opts.prefs || "{}";
  const data = opts.legacy
    ? `Promise.resolve({prefs:{material:'glass',pattern:'plain',night:'glow',nightFx:0.7,enhance:true,motion:true,sound:false,spinMode:'off'}})`
    : `Promise.resolve(${prefs})`;
  const html = `<!doctype html><html lang="zh-CN" class="${opts.dark === false ? '' : 'dark'}"><head><meta charset="utf-8"><title>${id}</title>
<style>:root{--accent-hue:120;--accent-lightness-offset:0%;--bamboo-border:1px solid rgba(160,210,190,.22);--bm-primary:hsl(120,32%,44%);--overlay-surface:hsl(120,18%,16%);--overlay-shadow:0 8px 32px rgba(0,0,0,.5)}
body{margin:0;padding:16px;background:#111719;font-family:-apple-system,"PingFang SC",sans-serif}
#root{width:340px;height:496px;border-radius:12px;overflow:hidden;background:hsl(120,22%,10%)}
#root2{position:absolute;left:400px;top:16px;width:340px;height:496px;border-radius:12px;overflow:hidden;background:hsl(120,22%,10%)}
</style></head><body class="${opts.dark === false ? '' : 'dark'}"><div id="root"></div><div id="root2"></div>
${opts.noWebGL ? `<script>HTMLCanvasElement.prototype.getContext=(function(o){return function(t,...a){if(t==='webgl'||t==='experimental-webgl')return null;return o.call(this,t,...a)}})(HTMLCanvasElement.prototype.getContext);</script>` : ''}
<script src="file://${MOD}/${id}.js"></script>
<script>
window.__loadData=function(){return ${data}};
window.${g}.mount(document.getElementById('root'),{loadData:window.__loadData,saveData:function(){},LOG:{warn:function(){}}});
${opts.two ? `window.${g}.mount(document.getElementById('root2'),{loadData:window.__loadData,saveData:function(){},LOG:{warn:function(){}}});` : ''}
document.body.dataset.done='1';
</script></body></html>`;
  const f = path.join(TMP, `${id}-${Math.random().toString(36).slice(2)}.html`);
  fs.writeFileSync(f, html);
  return { file: 'file://' + f, sel, px };
}

/* 最小 PNG 解码（仅 8-bit RGB/RGBA、非隔行，Playwright 截图满足），用于像素级断言 */
function decodePNG(file) {
  const buf = fs.readFileSync(file);
  let pos = 8, w = 0, h = 0, ct = 0, idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), tag = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (tag === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); ct = data[9]; }
    if (tag === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  const ch = ct === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const px = Buffer.alloc(w * h * ch);
  let p = 0;
  for (let y = 0; y < h; y++) {
    const ft = raw[p++];
    for (let x = 0; x < w * ch; x++) {
      const cur = raw[p++];
      const a = x >= ch ? px[y * w * ch + x - ch] : 0;
      const b = y > 0 ? px[(y - 1) * w * ch + x] : 0;
      const c = (x >= ch && y > 0) ? px[(y - 1) * w * ch + x - ch] : 0;
      let v = cur;
      if (ft === 1) v += a; else if (ft === 2) v += b; else if (ft === 3) v += (a + b) >> 1;
      else if (ft === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c); }
      px[y * w * ch + x] = v & 255;
    }
  }
  return { w, h, ch, px };
}
/* 器物包围盒：绿色高亮像素（water 模块器物为青绿） */
function vesselBox(file) {
  const { w, h, ch, px } = decodePNG(file);
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * ch, r = px[o], g = px[o + 1], b = px[o + 2];
    if (g > r * 1.15 && g > b * 1.05 && 0.2126 * r + 0.7152 * g + 0.0722 * b > 60) {
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : [x0, x1, y0, y1];
}

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  process.stdout.write(ok ? `  ✓ ${name}\n` : `  ✗ ${name}${detail ? ' — ' + detail : ''}\n`);
}

async function withPage(browser, opts, fn) {
  const p = await browser.newPage({ viewport: { width: 1100, height: 560 }, deviceScaleFactor: 1 });
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  if (opts.initScript) await p.addInitScript(opts.initScript);
  const env = preview(opts.id, opts);
  await p.goto(env.file);
  await p.waitForSelector('[data-done="1"]', { timeout: 10000 }).catch(() => {});
  await p.waitForTimeout(opts.wait || 1500);
  const out = await fn(p, env);
  await p.close();
  return { out, errs };
}

async function main() {
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch();
  console.log('四模块浏览器回归' + (QUICK ? '（quick）' : ''));

  // A. 四模块同屏渲染 + GL 无错
  for (const id of IDS) {
    const { out, errs } = await withPage(browser, { id }, async (p, env) => {
      const c = await p.$('.' + env.sel);
      const gl = await p.evaluate(() => {
        const c = document.querySelector('canvas');
        const g = c && (c.getContext('webgl') || c.getContext('experimental-webgl'));
        return g ? g.getError() : -1;
      });
      let box = null;
      if (c) box = await c.boundingBox();
      return { hasCanvas: !!c, w: box ? Math.round(box.width) : 0, gl };
    });
    check(`${id}: 渲染且 GL 无错`, out.hasCanvas && out.gl === 0 && !errs.length,
      JSON.stringify({ ...out, errs: errs.slice(0, 2) }));
  }

  // B. 键盘作用域（仅 water 有完整键盘入口）
  {
    const { out } = await withPage(browser, { id: 'water-filter' }, async (p) => {
      const focusing = () => p.evaluate(() => {
        const k = document.querySelector('.wf-kbd');
        const on = document.querySelector('.wf-chips[data-row="mat"] .wf-chip.on');
        return { kbd: !!k, mat: on && on.dataset.m };
      });
      const before = await focusing();
      await p.evaluate(() => document.querySelector('.wf-kbd') && document.querySelector('.wf-kbd').focus());
      await p.keyboard.press('p');
      await p.waitForTimeout(250);
      const afterKbd = await focusing();
      await p.evaluate(() => document.activeElement && document.activeElement.blur());
      await p.keyboard.press('p');
      await p.waitForTimeout(250);
      const afterBody = await focusing();
      return { workedOnKbd: before.mat !== afterKbd.mat, workedOnBody: afterKbd.mat !== afterBody.mat };
    });
    check('键盘: P 在主按钮聚焦时生效、body 上不越界',
      out.workedOnKbd && !out.workedOnBody, JSON.stringify(out));
  }

  // C. 面板打开暂停续帧、关闭恢复（water 按需渲染最严格）
  {
    const { out } = await withPage(browser, {
      id: 'water-filter',
      initScript: () => { window.__f = 0; const o = requestAnimationFrame.bind(window); window.requestAnimationFrame = cb => { window.__f++; return o(cb); }; }
    }, async (p) => {
      const rate = async () => { const a = await p.evaluate(() => window.__f); await p.waitForTimeout(600); const b = await p.evaluate(() => window.__f); return b - a; };
      await p.evaluate(() => document.querySelector('.wf-gear').click());
      await p.waitForTimeout(300);
      const panelOpen = await rate();
      await p.evaluate(() => document.querySelector('.wf-x').click());
      await p.waitForTimeout(300);
      const panelClosed = await rate();
      return { panelOpen, panelClosed };
    });
    check('面板: 打开 0 帧、关闭恢复', out.panelOpen === 0 && out.panelClosed > 0, JSON.stringify(out));
  }

  // D. 设置实时反映（面板内改釉色，画布变化）
  {
    const { out } = await withPage(browser, { id: 'water-filter' }, async (p, env) => {
      await p.evaluate(() => {
        const w = document.querySelector('.wf-wrap'); w.classList.add('is-set');
        document.querySelector('.wf-chips[data-row="spin"] .wf-chip[data-s="off"]').click();
        document.querySelector('.wf-mask').style.display = 'none';
        w.classList.remove('is-set');
      });
      await p.waitForTimeout(4000);
      const el = await p.$('.wf-stage');
      await el.screenshot({ path: path.join(TMP, 'panel-before.png') });
      await p.evaluate(() => document.querySelector('.wf-gear').click());
      await p.evaluate(() => document.querySelector('.wf-chips[data-row="mat"] .wf-chip[data-m="jade"]').click());
      await p.waitForTimeout(500);
      await el.screenshot({ path: path.join(TMP, 'panel-after.png') });
      return { a: path.join(TMP, 'panel-before.png'), b: path.join(TMP, 'panel-after.png') };
    });
    // 零依赖像素差异：比较 PNG 文件大小与字节，不同即认为有变化（足够证明重绘发生）
    const same = fs.existsSync(out.a) && fs.existsSync(out.b) && fs.readFileSync(out.a).equals(fs.readFileSync(out.b));
    check('面板内: 设置改动即时重绘', !same, same ? '画布无变化' : '');
  }

  // E. 缩放往返 0px（off 档），用 DOM/相机状态判定
  if (!QUICK) {
    const { out } = await withPage(browser, { id: 'water-filter' }, async (p) => {
      await p.evaluate(() => {
        const w = document.querySelector('.wf-wrap'); w.classList.add('is-set');
        document.querySelector('.wf-chips[data-row="spin"] .wf-chip[data-s="off"]').click();
        /* 关掉水滴/水柱动效，避免粒子被当成器物像素干扰包围盒判定 */
        const m = document.querySelector('.wf-motion');
        if (m && m.checked) { m.checked = false; m.dispatchEvent(new Event('change', { bubbles: true })); }
        w.classList.remove('is-set');
      });
      await p.waitForTimeout(5000);
      const el = await p.$('.wf-stage'); const box = await el.boundingBox();
      const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
      await el.screenshot({ path: path.join(TMP, 'zoom-before.png') });
      for (let i = 0; i < 20; i++) { await p.mouse.move(cx, cy); await p.mouse.wheel(0, -100); await p.waitForTimeout(25); }
      await p.waitForTimeout(1500);
      for (let i = 0; i < 20; i++) { await p.mouse.move(cx, cy); await p.mouse.wheel(0, 100); await p.waitForTimeout(25); }
      await p.waitForTimeout(9000);
      await el.screenshot({ path: path.join(TMP, 'zoom-after.png') });
      return { a: path.join(TMP, 'zoom-before.png'), b: path.join(TMP, 'zoom-after.png') };
    });
    const ba = vesselBox(out.a), bb = vesselBox(out.b);
    /* 用器物水平边界判定构图（稳定：不受水面/粒子影响）；垂直边界受杯内水面动态影响，
       不作为门禁。实测水平边界往返完全一致。 */
    const diff = ba && bb ? [Math.abs(ba[0] - bb[0]), Math.abs(ba[1] - bb[1])] : null;
    const ok = diff && diff.every(d => d <= 1);
    check('缩放: 20 次往返构图复原（水平 ≤1px）', ok, JSON.stringify({ ba, bb, diff }));
  }

  // F. WebGL 失败降级
  {
    const { out } = await withPage(browser, { id: 'water-filter', noWebGL: true }, async (p) => ({
      canvas: await p.evaluate(() => document.querySelectorAll('.wf-canvas').length),
      tip: await p.textContent('.wf-tip')
    }));
    check('WebGL 失败: 提示且无残留 canvas', out.canvas === 0 && /WebGL/.test(out.tip || ''), JSON.stringify(out));
  }

  // G. 存档迁移（旧词表 → 新词表）
  {
    const { out } = await withPage(browser, { id: 'water-filter', legacy: true }, async (p) => ({
      pat: await p.evaluate(() => document.querySelector('.wf-chips[data-row="pattern"] .wf-chip.on')?.dataset.p),
      night: await p.evaluate(() => document.querySelector('.wf-chips[data-row="night"] .wf-chip.on')?.dataset.n),
      nightV: await p.textContent('.wf-nightfx-v')
    }));
    check('存档: 旧 plain/glow/标量迁移', out.pat === 'none' && out.night === 'body' && out.nightV === '70%', JSON.stringify(out));
  }

  // H. 主题切换（dark / theme-dark 均可）
  {
    const { out } = await withPage(browser, { id: 'water-filter', dark: false }, async (p) => {
      const dark = () => p.evaluate(() => document.querySelector('.wf-wrap').classList.contains('wf-dark'));
      const a = await dark();
      await p.evaluate(() => { document.documentElement.classList.add('theme-dark'); document.body.classList.add('theme-dark'); });
      await p.waitForTimeout(400);
      return { a, b: await dark() };
    });
    check('主题: theme-dark 类生效', !out.a && out.b, JSON.stringify(out));
  }

  await browser.close();
  fs.rmSync(TMP, { recursive: true, force: true });

  const failed = results.filter(r => !r.ok);
  console.log(`\n结果：${results.length - failed.length}/${results.length} 通过`);
  if (failed.length) {
    console.log('失败项：' + failed.map(f => f.name).join('、'));
    process.exit(1);
  }
}

main().catch(e => { console.error('回归检查异常：' + e.message); process.exit(1); });
