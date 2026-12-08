/* MUB5 固件定制器 —— 页面逻辑: 图片处理、实时预览、弹窗、下载。补丁本身在 fw.js。 */
(function () {
  'use strict';
  const M = window.MUB5, $ = (id) => document.getElementById(id);
  const W = M.SCR_W, H = M.SCR_H;
  const MAX_FILE = 25 * 1024 * 1024, MAX_SIDE = 12000, MAX_PIXELS = 50e6, MIN_SIDE = 8;

  const st = {
    ready: false, view: 'home', menuPage: 4,
    wall: null,           // {src:canvas, sw, sh, zoom, cx, cy}
    wallPix: null, frameMode: 'none', frameSrc: null, framePix: null,
    icons: false, bootMode: 'off', bootSrc: null, bootImg: null,
    shutMode: 'off', shutSrc: null, shutImg: null,
    colors: {}, modes4: false, sp: M.SP_OFFICIAL, lcd: 120,
    result: null, error: null,
  };

  // ---------- 弹窗 ----------
  const HELP = {
    modes: { t: '升频模式增加到 4 档', b: `
      <p><b>这是什么：</b>MUB5 里有一颗数字芯片，会先把音乐的采样率成倍提高（“升频”），再交给后面的 R2R 解码。官方菜单里的 <b>M1 / M2</b> 就是两种升频倍数：<b>M1 = 2 倍，M2 = 16 倍</b>。</p>
      <p><b>开启后：</b>菜单里变成 <b>M1 / M2 / M3 / M4</b> 四档，按倍数从小到大排：2 倍、4 倍、8 倍、16 倍。中间的 4 倍、8 倍是这颗芯片本身支持、但官方没有开放的档位。</p>
      <p><b>注意档位含义变了：</b>M1 不变（2 倍）；<b>官方的 M2（16 倍）在这里叫 M4</b>；新的 M2 是 4 倍，M3 是 8 倍。机器原来设在 M2 的话，刷完显示还是 M2，但实际变成了 4 倍，想要原来的声音请手动切到 M4。</p>
      <p><b>风险：</b></p>
      <ul><li>4 倍和 8 倍官方没开放，后级在这两种速率下的表现没有经过原厂验证，可能出现<b>无声、杂音、爆音</b>。</li>
      <li>第一次切到 M2 / M3 时请<b>先把音量调到最低</b>。</li>
      <li>声音有没有变好因人而异，听不出区别很正常。不喜欢就切回 M1 或 M4（这两档和官方的 M1、M2 完全一样）。</li></ul>` },
    sp: { t: '运行内存（栈顶移动）', b: `
      <p><b>这是什么：</b>“栈”是程序干活时用的临时草稿纸。官方固件把栈顶放在 0x20016580，而芯片的内存一直到 0x20020000 才结束，中间约 38 KB 空着没人用。</p>
      <p><b>开启后：</b>把栈顶往后挪，让这段空闲内存也能当草稿纸用。如果界面复杂时（比如加了壁纸）草稿纸不够用导致卡死，这样做理论上能缓解。</p>
      <p><b>风险：</b></p>
      <ul><li>“卡死是因为栈不够”只是推测，<b>没有被证实</b>，所以这项可能完全没有效果。</li>
      <li>如果官方固件其实悄悄用了那段内存（目前没发现），挪过去反而会出问题，表现为开机后死机或乱码。遇到就改回“官方原版”重新刷。</li></ul>` },
    lcd: { t: '开机加速（屏幕复位等待）', b: `
      <p><b>这是什么：</b>开机时固件要先让屏幕芯片“重启”一下：拉低复位线等 120 毫秒，松开再等 120 毫秒。这是屏幕说明书里最保守的写法。</p>
      <p><b>开启后：</b>把这两次等待缩短（例如各 10 毫秒），开机能快大约 0.2 秒。屏幕芯片实际只需要十几毫秒就够了。</p>
      <p><b>风险：</b></p>
      <ul><li>等得太短，个别屏幕（尤其是天冷的时候）可能来不及准备好，表现为<b>开机花屏、白屏或黑屏</b>，但声音功能不受影响。</li>
      <li>遇到这种情况就选长一点的时间，或改回 120 ms 重新刷。</li></ul>` },
  };
  function dialog(title, html, confirm) {
    return new Promise((resolve) => {
      const d = $('dlg'); $('dlgT').textContent = title; $('dlgB').innerHTML = html;
      $('dlgNo').hidden = !confirm; $('dlgYes').textContent = confirm ? '我知道风险，开启' : '知道了';
      const done = (v) => { d.removeEventListener('close', onClose); $('dlgYes').onclick = $('dlgNo').onclick = null; if (d.open) d.close(); resolve(v); };
      const onClose = () => done(false);
      d.addEventListener('close', onClose);
      $('dlgYes').onclick = () => done(true); $('dlgNo').onclick = () => done(false);
      d.showModal();
    });
  }
  const askRisk = (key) => dialog('试验功能：' + HELP[key].t, '<p><b>⚠️ 请谨慎使用。</b>这是试验功能，没有经过充分的真机验证。</p>' + HELP[key].b, true);

  // ---------- 读图片 (严格检查) ----------
  async function loadImage(file) {
    if (!file) throw new Error('没有选到文件');
    if (file.size === 0) throw new Error('这个文件是空的');
    if (file.size > MAX_FILE) throw new Error('文件太大了（' + (file.size / 1048576).toFixed(1) + ' MB），请选 25 MB 以内的图片');
    const name = (file.name || '').toLowerCase();
    if (/\.(heic|heif)$/.test(name) || /heic|heif/.test(file.type)) throw new Error('浏览器读不了 HEIC 格式（iPhone 原图）。请先在相册里导出成 JPG 再选');
    if (file.type && !/^image\//.test(file.type)) throw new Error('这不是图片文件（' + file.type + '）');
    let bmp;
    try { bmp = await createImageBitmap(file); }
    catch (e) { throw new Error('这个文件不是浏览器能识别的图片，或者已经损坏'); }
    const w = bmp.width, h = bmp.height;
    if (!(w >= MIN_SIDE && h >= MIN_SIDE)) throw new Error('图片太小了（' + w + '×' + h + '），至少要 ' + MIN_SIDE + '×' + MIN_SIDE);
    if (w > MAX_SIDE || h > MAX_SIDE || w * h > MAX_PIXELS) throw new Error('图片尺寸太大了（' + w + '×' + h + '），请先缩小到 ' + MAX_SIDE + ' 像素以内');
    const k = Math.min(1, 2400 / Math.max(w, h));           // 内部最多保留 2400 像素宽, 足够了
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, c.width, c.height);
    if (bmp.close) bmp.close();
    try { g.getImageData(0, 0, 1, 1); } catch (e) { throw new Error('浏览器不允许读取这张图片的像素'); }
    return { canvas: c, w: c.width, h: c.height, ow: w, oh: h };
  }
  function bindDrop(dropId, fileId, onFile) {
    const d = $(dropId), f = $(fileId);
    d.addEventListener('click', () => f.click());
    d.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); f.click(); } });
    f.addEventListener('change', () => { const x = f.files[0]; f.value = ''; if (x) onFile(x); });
    d.addEventListener('dragover', (e) => { e.preventDefault(); d.classList.add('over'); });
    d.addEventListener('dragleave', () => d.classList.remove('over'));
    d.addEventListener('drop', (e) => { e.preventDefault(); d.classList.remove('over'); const x = e.dataTransfer.files[0]; if (x) onFile(x); });
  }
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());

  // ---------- 壁纸处理 ----------
  function boxBlur(px, w, h, r) {                 // 三次方框模糊 ≈ 高斯
    if (r <= 0) return;
    const tmp = new Float32Array(w * h * 3), src = new Float32Array(w * h * 3);
    for (let i = 0; i < w * h; i++) { src[i * 3] = px[i * 4]; src[i * 3 + 1] = px[i * 4 + 1]; src[i * 3 + 2] = px[i * 4 + 2]; }
    const pass = (a, b, horiz) => {
      const n = 2 * r + 1;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
        let s = 0;
        for (let k = -r; k <= r; k++) {
          const xx = horiz ? Math.min(w - 1, Math.max(0, x + k)) : x, yy = horiz ? y : Math.min(h - 1, Math.max(0, y + k));
          s += a[(yy * w + xx) * 3 + c];
        }
        b[(y * w + x) * 3 + c] = s / n;
      }
    };
    for (let i = 0; i < 2; i++) { pass(src, tmp, true); pass(tmp, src, false); }
    for (let i = 0; i < w * h; i++) { px[i * 4] = src[i * 3]; px[i * 4 + 1] = src[i * 3 + 1]; px[i * 4 + 2] = src[i * 3 + 2]; }
  }
  function quantize565(px, w, h, dither) {        // 原地量化到 RGB565 能表示的颜色
    const lv = [31, 63, 31];
    if (!dither) { for (let i = 0; i < w * h; i++) for (let c = 0; c < 3; c++) px[i * 4 + c] = Math.round(Math.round(px[i * 4 + c] * lv[c] / 255) * 255 / lv[c]); return; }
    const f = new Float32Array(w * h * 3);
    for (let i = 0; i < w * h; i++) for (let c = 0; c < 3; c++) f[i * 3 + c] = px[i * 4 + c];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
      const i = (y * w + x) * 3 + c, old = Math.min(255, Math.max(0, f[i]));
      const q = Math.round(Math.round(old * lv[c] / 255) * 255 / lv[c]), e = old - q;
      px[(y * w + x) * 4 + c] = q;
      if (x + 1 < w) f[i + 3] += e * 7 / 16;
      if (y + 1 < h) { if (x > 0) f[i + w * 3 - 3] += e * 3 / 16; f[i + w * 3] += e * 5 / 16; if (x + 1 < w) f[i + w * 3 + 3] += e / 16; }
    }
  }
  function wallGeom() {
    const a = st.wall, s = Math.max(W / a.sw, H / a.sh) * a.zoom, vw = W / s, vh = H / s;
    a.cx = Math.min(a.sw - vw / 2, Math.max(vw / 2, a.cx)); a.cy = Math.min(a.sh - vh / 2, Math.max(vh / 2, a.cy));
    return { s, vw, vh, x: a.cx - vw / 2, y: a.cy - vh / 2 };
  }
  function computeWall() {
    if (!st.wall) { st.wallPix = null; return; }
    const g0 = wallGeom(), c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H); g.imageSmoothingQuality = 'high';
    g.drawImage(st.wall.src, g0.x, g0.y, g0.vw, g0.vh, 0, 0, W, H);
    const id = g.getImageData(0, 0, W, H), px = id.data;
    boxBlur(px, W, H, +$('wallBlur').value);
    const k = 1 - (+$('wallDim').value) / 100;
    for (let i = 0; i < W * H; i++) { px[i * 4] *= k; px[i * 4 + 1] *= k; px[i * 4 + 2] *= k; px[i * 4 + 3] = 255; }
    quantize565(px, W, H, $('wallDither').checked);
    st.wallPix = M.encodePixels(px, W, H, false);
    const cg = $('crop').getContext('2d'); g.putImageData(id, 0, 0); cg.imageSmoothingEnabled = false; cg.drawImage(c, 0, 0, 640, 340);
  }
  function setupWall() {
    bindDrop('wallDrop', 'wallFile', async (file) => {
      $('wallErr').textContent = '';
      try {
        const im = await loadImage(file);
        st.wall = { src: im.canvas, sw: im.w, sh: im.h, zoom: 1, cx: im.w / 2, cy: im.h / 2 };
        $('wallZoom').value = 100; $('cropWrap').hidden = false;
        if (im.ow < W || im.oh < H) $('wallErr').textContent = '提示：这张图只有 ' + im.ow + '×' + im.oh + '，比屏幕（320×170）还小，放大后会有点糊。仍然可以用。';
        syncOutputs(); computeWall(); rebuild();
      } catch (e) { $('wallErr').textContent = '没有使用这张图：' + e.message; }
    });
    for (const id of ['wallZoom', 'wallDim', 'wallBlur', 'wallDither']) $(id).addEventListener('input', () => { if (!st.wall) return; st.wall.zoom = +$('wallZoom').value / 100; syncOutputs(); computeWall(); rebuild(); });
    $('wallClear').addEventListener('click', () => { st.wall = null; st.wallPix = null; $('cropWrap').hidden = true; $('wallErr').textContent = ''; rebuild(); });
    const cv = $('crop'); let drag = null;
    cv.addEventListener('pointerdown', (e) => { if (!st.wall) return; drag = { x: e.clientX, y: e.clientY, cx: st.wall.cx, cy: st.wall.cy }; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener('pointermove', (e) => {
      if (!drag || !st.wall) return; const g0 = wallGeom(), k = W / cv.clientWidth / g0.s;
      st.wall.cx = drag.cx - (e.clientX - drag.x) * k; st.wall.cy = drag.cy - (e.clientY - drag.y) * k; computeWall(); rebuild();
    });
    const up = () => { drag = null; }; cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  }

  // ---------- 开机 / 关机图 ----------
  function makeLogo(src, scalePct) {
    if (!src.box) {                              // 先裁掉四周的透明留白
      const a = src.canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, src.w, src.h).data;
      let x0 = src.w, y0 = src.h, x1 = -1, y1 = -1;
      for (let y = 0; y < src.h; y++) for (let x = 0; x < src.w; x++) if (a[(y * src.w + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      if (x1 < 0) throw new Error('这张图是全透明的，什么也看不见');
      src.box = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
    }
    const bx = src.box, fit = Math.min(M.LOGO_MAX_W / bx.w, M.LOGO_MAX_H / bx.h) * scalePct / 100;
    const w = Math.min(M.LOGO_MAX_W, Math.max(1, Math.round(bx.w * fit))), h = Math.min(M.LOGO_MAX_H, Math.max(1, Math.round(bx.h * fit)));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(src.canvas, bx.x, bx.y, bx.w, bx.h, 0, 0, w, h);
    const px = g.getImageData(0, 0, w, h).data; let vis = 0;
    for (let i = 0; i < w * h; i++) { if (px[i * 4 + 3] === 0) { px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = 0; } else vis++; }
    if (vis === 0) throw new Error('这张图是全透明的，什么也看不见');
    quantize565(px, w, h, false);
    return { w, h, data: M.encodePixels(px, w, h, true) };
  }
  function setupLogo(key) {                       // key: 'boot' | 'shut'
    const upd = () => {
      const src = st[key + 'Src']; $(key + 'Err').textContent = ''; $(key + 'Ok').textContent = '';
      if (!src) { st[key + 'Img'] = null; return; }
      try { const im = makeLogo(src, +$(key + 'Scale').value); st[key + 'Img'] = im; $(key + 'Ok').textContent = '已就绪：实际显示 ' + im.w + '×' + im.h + ' 像素'; }
      catch (e) { st[key + 'Img'] = null; $(key + 'Err').textContent = e.message; }
    };
    bindDrop(key + 'Drop', key + 'File', async (file) => {
      try { st[key + 'Src'] = await loadImage(file); $(key + 'Scale').value = 100; $(key + 'ScaleRow').hidden = false; syncOutputs(); upd(); rebuild(); }
      catch (e) { $(key + 'Ok').textContent = ''; $(key + 'Err').textContent = '没有使用这张图：' + e.message; }
    });
    $(key + 'Scale').addEventListener('input', () => { syncOutputs(); upd(); rebuild(); });
  }

  // ---------- 按钮边框 ----------
  function rrect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  function computeFrame() {
    const TW = M.TILE_W, TH = M.TILE_H; st.framePix = null;
    if (st.frameMode === 'none') return;
    const c = document.createElement('canvas'); c.width = TW; c.height = TH; const g = c.getContext('2d', { willReadFrequently: true });
    if (st.frameMode === 'gen') {
      const col = $('frameColor').value, lw = +$('frameLine').value, fill = +$('frameFill').value / 100;
      if (!/^#[0-9a-f]{6}$/i.test(col)) return;
      rrect(g, lw / 2, lw / 2, TW - lw, TH - lw, 8 - lw / 2);
      if (fill > 0) { g.globalAlpha = fill; g.fillStyle = col; g.fill(); g.globalAlpha = 1; }
      g.strokeStyle = col; g.lineWidth = lw; g.stroke();
    } else {
      if (!st.frameSrc) return;
      g.imageSmoothingQuality = 'high'; g.drawImage(st.frameSrc.canvas, 0, 0, TW, TH);
    }
    const px = g.getImageData(0, 0, TW, TH).data;
    for (let i = 0; i < TW * TH; i++) if (px[i * 4 + 3] === 0) px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = 0;
    quantize565(px, TW, TH, false);
    st.framePix = M.encodePixels(px, TW, TH, true);
  }

  // ---------- 颜色 ----------
  const COLORS = [
    ['主界面', [['homeText', '主要文字', '采样率、音量数字、底部中间的图标'], ['homeAccent', '强调色', '“PCM/DSD” 字样、音量条、增益小方块'], ['track', '音量条底色', '音量条没填满的部分']]],
    ['设置菜单', [['tileBorder', '按钮边框', '没选中时的边框（选中时固定是白色）'], ['tileText', '按钮文字', '按钮里显示的当前设置值（按钮下方的名字固定是白色）'], ['panelBorder', '面板边框', '各页面里大方框、弹窗的边框'], ['highlight', '选中高亮', '选项被选中时的底色']]],
    ['菜单图标', [['icon1', '图标 · 输入 / 输出类', 'Input、Output、BT'], ['icon2', '图标 · 声音类', 'Gain、Mode、FINE、VOL、Line out、HPA-PSV、VOL-Knob'], ['icon3', '图标 · 电源 / 电池类', 'DC-CHG、BYP-BAT、Auto off、Lock'], ['icon4', '图标 · 屏幕 / 系统类', 'LCD-B/L、LCD Close、Display、About']]],
    ['开机画面', [['bootText', '开机提示词', '']]],
  ];
  const KON_COLORS = { homeText: '#ffebb5', homeAccent: '#ade7e6', track: '#292821', panelBorder: '#6b2d4a', tileBorder: '#ff6dad', tileText: '#ff6dad', highlight: '#ff6dad', icon1: '#7bd7ff', icon2: '#cea2ff', icon3: '#8ce3b5', icon4: '#ffe38c', bootText: '#ffe38c' };
  const COLOR_VIEW = { homeText: 'home', homeAccent: 'home', track: 'home', bootText: 'boot' };
  function syncColors() {
    for (const role of Object.keys(M.COLOR_ROLES)) {
      const v = st.colors[role], row = $('c_' + role); if (!row) continue;
      row.querySelector('input').value = v || '#' + M.COLOR_ROLES[role];
      row.querySelector('.st').textContent = v ? v.toLowerCase() : '官方';
      row.querySelector('button').disabled = !v;
    }
  }
  function setupColors() {
    const box = $('colorRows');
    for (const [title, rows] of COLORS) {
      const t = document.createElement('div'); t.className = 'ctitle'; t.textContent = title; box.appendChild(t);
      for (const [role, name, desc] of rows) {
        const r = document.createElement('div'); r.className = 'crow'; r.id = 'c_' + role;
        const inp = document.createElement('input'); inp.type = 'color'; inp.setAttribute('aria-label', name);
        const nm = document.createElement('div'); nm.className = 'nm'; nm.textContent = name;
        if (desc) { const sm = document.createElement('small'); sm.textContent = desc; nm.appendChild(sm); }
        const stt = document.createElement('span'); stt.className = 'st';
        const b = document.createElement('button'); b.textContent = '恢复';
        r.append(inp, nm, stt, b); box.appendChild(r);
        inp.addEventListener('input', () => { if (!/^#[0-9a-f]{6}$/i.test(inp.value)) return; st.colors[role] = inp.value; syncColors(); setView(COLOR_VIEW[role] || 'menu'); rebuild(); });
        b.addEventListener('click', () => { delete st.colors[role]; syncColors(); rebuild(); });
      }
    }
    $('colKon').addEventListener('click', () => { st.colors = Object.assign({}, KON_COLORS); syncColors(); rebuild(); });
    $('colReset').addEventListener('click', () => { st.colors = {}; syncColors(); rebuild(); });
    syncColors();
  }

  // ---------- 预览 (从成品固件里读图、读字体来画) ----------
  function Screen() { this.p = new Uint8ClampedArray(W * H * 4); for (let i = 3; i < this.p.length; i += 4) this.p[i] = 255; }
  Screen.prototype.px = function (x, y, r, g, b, a) {
    if (x < 0 || y < 0 || x >= W || y >= H || a <= 0) return; const i = (y * W + x) * 4, p = this.p, k = a / 255;
    p[i] += (r - p[i]) * k; p[i + 1] += (g - p[i + 1]) * k; p[i + 2] += (b - p[i + 2]) * k;
  };
  Screen.prototype.rect = function (x, y, w, h, c) { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.px(x + i, y + j, c[0], c[1], c[2], 255); };
  Screen.prototype.image = function (im, x, y) { for (let j = 0; j < im.h; j++) for (let i = 0; i < im.w; i++) { const o = (j * im.w + i) * 4; this.px(x + i, y + j, im.rgba[o], im.rgba[o + 1], im.rgba[o + 2], im.rgba[o + 3]); } };
  Screen.prototype.canvas = function (fn) {       // 用 canvas 画矢量 (圆角框), 再贴回来
    const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'); fn(g);
    const d = g.getImageData(0, 0, W, H).data; for (let i = 0; i < W * H; i++) if (d[i * 4 + 3]) this.px(i % W, (i / W) | 0, d[i * 4], d[i * 4 + 1], d[i * 4 + 2], d[i * 4 + 3]);
  };
  Screen.prototype.text = function (font, s, x, top, c) {
    let pen = x; const base = top + font.lineHeight - font.baseLine;
    for (const ch of s) {
      const cp = ch.codePointAt(0); if (!font.has(cp)) continue;
      const { q, a } = font.alpha(font.map.get(cp));
      for (let j = 0; j < q.h; j++) for (let i = 0; i < q.w; i++) this.px(pen + q.ox + i, base - q.oy - q.h + j, c[0], c[1], c[2], a[j * q.w + i]);
      pen += (q.adv + 8) >> 4;
    }
  };
  Screen.prototype.center = function (font, s, dx, dy, c, cx, cy) {     // LVGL 的居中对齐 + 偏移
    const w = font.textWidth(s); this.text(font, s, (cx === undefined ? W / 2 : cx) + dx - (w >> 1), (cy === undefined ? H / 2 : cy) + dy - (font.lineHeight >> 1), c);
  };
  const OFFICIAL_TEXT = 'MUB5 R2R DAC & AMPLIFIER';
  const WHITE = [255, 255, 255], BLACK = [0, 0, 0];
  function cpAt(d, addr) { const o = addr - M.B; return String.fromCodePoint(((d[o] & 0x0f) << 12) | ((d[o + 1] & 0x3f) << 6) | (d[o + 2] & 0x3f)); }
  function cstr(d, addr) { let s = ''; for (let o = addr - M.B; d[o]; o++) s += String.fromCharCode(d[o]); return s; }

  // 6 个菜单页: [图标字符串地址, 名字, 图标颜色组, 示例设置值]
  const MENU_PAGES = [
    [[0x0802D81C, 'Input', 'icon1', 'USB'], [0x0802D834, 'Gain', 'icon2', 'High'], [0x0802D844, 'DC-CHG', 'icon3', 'ON']],
    [[0x0802E9C0, 'Output', 'icon1', 'PO'], [0x0802E9D8, 'Lock', 'icon3', 'ALL'], [0x0802E9E8, 'Mode', 'icon2', 'M1']],
    [[0x0802F83C, 'LCD-B/L', 'icon4', '5'], [0x0802F854, 'LCD Close', 'icon4', '30S'], [0x0802F864, 'Auto off', 'icon3', 'OFF']],
    [[0x080302C0, 'FINE', 'icon2', 'L+0/R+0'], [0x080302D8, 'BYP-BAT', 'icon3', 'OFF'], [0x080302E8, 'About', 'icon4', 'MUB5']],
    [[0x08031794, 'BT', 'icon1', 'OFF'], [0x080317B0, 'VOL', 'icon2', 'Normal'], [0x080317C0, 'Line out', 'icon2', 'SE 1.4V']],
    [[0x0803365C, 'HPA-PSV', 'icon2', '\u00B16V-def'], [0x08033680, 'Display', 'icon4', '1'], [0x08033690, 'VOL-Knob', 'icon2', 'CW+']],
  ];
  function render() {
    const r = st.result, cv = $('screen'), g = cv.getContext('2d');
    if (!r) { g.fillStyle = '#000'; g.fillRect(0, 0, W, H); return; }
    const d = r.bin, F = (a) => new M.Font(d, a), sc = new Screen();
    const fD = F(0x08051524), fB = F(0x0804BB48), C = (role) => M.colorOf(d, role);
    if (st.view === 'home') {
      if (r.dsc.wall) sc.image(M.imgToRGBA(d, r.dsc.wall), 0, 0);
      sc.text(fD, 'USB', 26, 11, WHITE);
      sc.center(F(0x08040A00), '', 123, -64, WHITE);
      sc.center(fB, 'PCM', -76, -20, C('homeAccent')); sc.center(fB, '-', -23, -22, WHITE); sc.center(fB, '44.1kHz', 49, -20, C('homeText'));
      sc.rect(30, 109, 230, 3, C('track')); sc.rect(30, 109, 138, 3, C('homeAccent')); sc.rect(165, 106, 7, 8, BLACK); sc.rect(166, 107, 5, 6, WHITE);
      sc.center(fD, '60', 125, 26, C('homeText'));
      const acc = C('homeAccent'); sc.canvas((c) => { c.fillStyle = 'rgb(' + acc.join(',') + ')'; rrect(c, 27, 140, 17, 17, 2); c.fill(); });
      sc.center(fD, 'H', -1, 0, BLACK, 35, 148);
      sc.center(fD, 'PO', -62, 65, WHITE);
      sc.center(F(0x0804BC64), '', 0, 5, C('homeText'), 160, 145);
      sc.center(fD, 'M1', 62, 65, WHITE);
      sc.center(F(0x08053E50), '', 125, 63, WHITE);
    } else if (st.view === 'menu') {
      const fI = F(0x08046F18), fC = F(0x0804D894), fH = F(0x0803F8F8), tb = C('tileBorder'), pb = C('panelBorder');
      const frame = r.dsc.frame ? M.imgToRGBA(d, r.dsc.frame) : null;
      // 顶栏三个小图标 + 下方大面板
      [[0x08031340, 32], [0x08031350, 160], [0x0803135C, 288]].forEach(([a, x]) => sc.center(fH, cpAt(d, a), 0, 0, WHITE, x, 17));
      sc.canvas((c) => { c.strokeStyle = 'rgb(' + pb.join(',') + ')'; c.lineWidth = 2; c.strokeRect(1, 52, W - 2, H - 53); });
      MENU_PAGES[st.menuPage].forEach(([ia, name, grp, val], k) => {
        const cx = 160 + (k - 1) * 102, cy = 97, x0 = cx - 34, y0 = cy - 33, focus = k === 0;
        if (frame) sc.image(frame, x0, y0);
        if (!frame || focus) sc.canvas((c) => { c.strokeStyle = focus ? '#fff' : 'rgb(' + tb.join(',') + ')'; c.lineWidth = 2; rrect(c, x0 + 1, y0 + 1, 66, 64, frame ? 7 : 9); c.stroke(); });
        sc.center(fI, cpAt(d, ia), 0, -10, C(grp), cx, cy); sc.center(fD, val, 0, 20, C('tileText'), cx, cy);
        sc.center(fC, name, 0, 0, WHITE, cx, 145);
      });
    } else if (st.view === 'boot') {
      const im = M.imgToRGBA(d, r.dsc.boot); sc.image(im, W / 2 - (im.w >> 1), 65 - (im.h >> 1));
      const t = M.decodeBranch(d, M.A.site_boot_text).target;
      const sa = t === M.A.label_set_text ? M.A.boot_text : new DataView(d.buffer).getUint32(t + 8 - M.B, true);
      sc.center(fD, cstr(d, sa), 0, 30, C('bootText'));
    } else {
      if (r.dsc.bye) { const im = M.imgToRGBA(d, r.dsc.bye); sc.image(im, W / 2 - (im.w >> 1), 65 - (im.h >> 1)); sc.center(fB, 'Goodbye', 0, 30, WHITE); }
      else sc.center(fB, 'Goodbye', 0, 0, WHITE);
    }
    g.putImageData(new ImageData(sc.p, W, H), 0, 0);
  }

  // ---------- 生成 ----------
  function options() {
    const o = { icons: st.icons, modes4: st.modes4, sp: st.sp, lcdMs: st.lcd, colors: Object.assign({}, st.colors) };
    if (st.wallPix) o.wallpaper = st.wallPix;
    if (st.frameMode !== 'none') { if (!st.framePix) throw new Error('边框：还没有选边框图'); o.frame = st.framePix; }
    if (st.bootMode === 'file') { if (!st.bootImg) throw new Error('开机画面：选了“换成我的图”，但还没有可用的图片'); o.bootImg = st.bootImg; }
    if (st.shutMode === 'boot') o.shutImg = 'boot';
    else if (st.shutMode === 'file') { if (!st.shutImg) throw new Error('关机画面：选了“单独上传”，但还没有可用的图片'); o.shutImg = st.shutImg; }
    { const t = $('bootText').value, e = M.checkBootText(t); if (e) throw new Error('开机提示词：' + e); if (t !== OFFICIAL_TEXT) o.bootText = t; }
    return o;
  }
  function rebuild() {
    if (!st.ready) return;
    try { st.result = M.build(options()); st.error = null; }
    catch (e) { st.error = e.message || String(e); if (!e.isValidation && !/^(边框|开机|关机)/.test(st.error)) console.error(e); }
    render(); showStatus();
  }
  function showStatus() {
    const s = $('status'), r = st.result;
    if (st.error) {
      s.innerHTML = '<p class="bad">✗ 现在还不能生成固件：</p><p></p><p class="small">改好上面这一项后会自动重新生成。预览里显示的是上一次成功的结果。</p>';
      s.children[1].textContent = st.error;
    } else if (r) {
      const kb = (r.size / 1024).toFixed(0);
      s.innerHTML = '<p style="color:var(--ok);font-weight:600">✓ 固件已生成并通过自检</p><ul></ul><p class="small">大小 ' + kb + ' KB / 1024 KB' + (r.notes.length ? '' : '。') + '</p>';
      const ul = s.children[1];
      if (!r.notes.length) { const li = document.createElement('li'); li.textContent = '目前没有任何改动，和官方 V2.6H1 完全一样'; ul.appendChild(li); }
      for (const n of r.notes) { const li = document.createElement('li'); li.textContent = n; ul.appendChild(li); }
    }
    const ok = !st.error && !!r;
    $('dl').disabled = !(ok && $('agree').checked);
    $('dlHint').textContent = !ok ? '' : $('agree').checked ? '' : '勾选上面的免责声明后才能下载。';
  }
  function download() {
    if (st.error || !st.result || !$('agree').checked) return;
    const r = st.result, back = M.parseHex(r.hex);          // 下载前再核对一次
    if (back.data.length !== r.bin.length || back.data.some((v, i) => v !== r.bin[i])) { st.error = '导出前核对失败'; showStatus(); return; }
    const t = new Date(), p = (n) => String(n).padStart(2, '0');
    const name = 'MUB5-V2.6H1-custom-' + t.getFullYear() + p(t.getMonth() + 1) + p(t.getDate()) + '-' + p(t.getHours()) + p(t.getMinutes()) + '.hex';
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([r.hex], { type: 'application/octet-stream' })); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    $('dlHint').textContent = '已下载 ' + name + '。刷入方法见左边“帮助”。';
    dialog('固件已下载 🎉', '<p>文件 <b>' + name + '</b> 已保存到你的下载文件夹，刷入方法见页面里的“帮助”。</p>' +
      '<p>这个工具免费、开源。<b>如果帮助到你</b>，欢迎用微信扫码请作者喝杯奶茶 🧋 完全自愿，不赞赏也可以一直免费用。</p>' +
      '<img class="zs" src="zanshang.jpg" alt="TwinIsland 的微信赞赏码" width="260" height="260">', false);
  }

  // ---------- 控件 ----------
  const radio = (name) => document.querySelector('input[name=' + name + ']:checked').value;
  const setRadio = (name, v) => { document.querySelector('input[name=' + name + '][value="' + v + '"]').checked = true; };
  function syncOutputs() {
    $('wallZoomO').textContent = (+$('wallZoom').value / 100).toFixed(1) + '×'; $('wallDimO').textContent = $('wallDim').value + '%'; $('wallBlurO').textContent = $('wallBlur').value;
    $('frameLineO').textContent = $('frameLine').value; $('frameFillO').textContent = $('frameFill').value + '%';
    $('bootScaleO').textContent = $('bootScale').value + '%'; $('shutScaleO').textContent = $('shutScale').value + '%';
  }
  function syncText() {
    const t = $('bootText').value, e = M.checkBootText(t);
    $('textErr').textContent = e || '';
    $('textInfo').textContent = t.length + ' / ' + M.TEXT_MAX + ' 个字符，宽 ' + M.fontText.textWidth(t) + ' / ' + M.TEXT_MAX_PX + ' 像素' + (t.length === 0 ? '（留空 = 不显示文字）' : t === OFFICIAL_TEXT ? '（官方原文）' : '');
  }
  function setup() {
    setupWall(); setupLogo('boot'); setupLogo('shut'); setupColors();
    document.querySelectorAll('input[name=icons]').forEach((el) => el.addEventListener('change', () => { st.icons = radio('icons') === '1'; if (st.icons) setView('menu'); rebuild(); }));
    const frameChange = () => { st.frameMode = radio('frame'); $('frameGen').hidden = st.frameMode !== 'gen'; $('frameUp').hidden = st.frameMode !== 'file'; syncOutputs(); computeFrame(); if (st.frameMode !== 'none') setView('menu'); rebuild(); };
    document.querySelectorAll('input[name=frame]').forEach((el) => el.addEventListener('change', frameChange));
    for (const id of ['frameColor', 'frameLine', 'frameFill']) $(id).addEventListener('input', frameChange);
    bindDrop('frameDrop', 'frameFile', async (file) => {
      $('frameErr').textContent = '';
      try { st.frameSrc = await loadImage(file); frameChange(); } catch (e) { $('frameErr').textContent = '没有使用这张图：' + e.message; }
    });
    document.querySelectorAll('input[name=boot]').forEach((el) => el.addEventListener('change', () => { st.bootMode = radio('boot'); $('bootUp').hidden = st.bootMode !== 'file'; setView('boot'); rebuild(); }));
    document.querySelectorAll('input[name=shut]').forEach((el) => el.addEventListener('change', () => { st.shutMode = radio('shut'); $('shutUp').hidden = st.shutMode !== 'file'; setView('bye'); rebuild(); }));
    $('bootText').addEventListener('input', () => { syncText(); setView('boot'); rebuild(); });

    // 试验功能: 从官方值改成别的值时先弹风险提示, 取消就恢复原样
    document.querySelectorAll('input[name=modes]').forEach((el) => el.addEventListener('change', async () => {
      const want = radio('modes') === '1';
      if (want && !st.modes4 && !(await askRisk('modes'))) { setRadio('modes', '0'); return; }
      st.modes4 = want; rebuild();
    }));
    $('spSel').addEventListener('change', async () => {
      const v = parseInt($('spSel').value, 16);
      if (v !== M.SP_OFFICIAL && st.sp === M.SP_OFFICIAL && !(await askRisk('sp'))) { $('spSel').value = '0x' + st.sp.toString(16).toUpperCase(); return; }
      st.sp = v; rebuild();
    });
    document.querySelectorAll('input[name=lcd]').forEach((el) => el.addEventListener('change', async () => {
      const v = +radio('lcd');
      if (v !== 120 && st.lcd === 120 && !(await askRisk('lcd'))) { setRadio('lcd', '120'); return; }
      st.lcd = v; rebuild();
    }));
    document.querySelectorAll('button.q').forEach((b) => b.addEventListener('click', () => { const h = HELP[b.dataset.help]; dialog(h.t, h.b, false); }));

    document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => setView(b.dataset.v)));
    MENU_PAGES.forEach((pg, i) => {
      const b = document.createElement('button'); b.textContent = pg.map((t) => t[1]).join(' · '); b.title = '菜单第 ' + (i + 1) + ' 页';
      b.addEventListener('click', () => { st.menuPage = i; setView('menu'); }); $('menuPages').appendChild(b);
    });
    $('agree').addEventListener('change', showStatus);
    $('dl').addEventListener('click', download);
    syncOutputs(); syncText();
  }
  function setView(v) {
    st.view = v; document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
    $('menuPages').hidden = v !== 'menu';
    document.querySelectorAll('#menuPages button').forEach((b, i) => b.classList.toggle('on', i === st.menuPage));
    render();
  }

  (async function main() {
    const bs = $('baseState');
    try {
      if (!window.MUB5_DATA) throw new Error('缺少 data.js');
      await M.init(window.MUB5_DATA);
      bs.textContent = '✓ 官方固件 V2.6H1 校验通过'; bs.className = 'ok';
      st.ready = true; setup(); rebuild();
    } catch (e) {
      bs.textContent = '✗ 无法使用：' + e.message; bs.className = 'bad';
      $('status').innerHTML = '<p class="bad">网页文件不完整或已损坏，无法生成固件。请重新获取 editor 文件夹。</p>';
      console.error(e);
    }
  })();
})();
