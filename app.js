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
    icons: {}, iconOwn: {}, battCp: 0xE621, battRole: 'battNormal', lockCp: 0xE63A, bootMode: 'off', bootSrc: null, bootImg: null,
    shutMode: 'off', shutSrc: null, shutImg: null,
    fontMode: 'off', fontFamily: null, fontSet: null,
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
    frameai: { t: '用 AI 生成按钮边框', b: `
      <p><b>要什么样的图：</b>一张接近正方形（68×66）的<b>透明底 PNG</b>，只有四周一圈有图案，<b>中间必须是透明的</b>（图标和文字要显示在中间）。边框是彩色的，图里什么颜色，屏幕上就是什么颜色。</p>
      <p><b>提示词可以这样写</b>（把【】里换成你想要的主题）：</p>
      <pre class="prompt">一个圆角正方形的装饰边框，主题是【樱花 / 吉他和音符 / 赛博朋克霓虹】，只有四周一圈有图案，中间大面积完全留空，透明背景，像素风，线条粗一点、颜色鲜艳，不要文字，不要阴影和渐变，正面平视，边框紧贴画面四边</pre>
      <ul><li>屏幕上只有 68×66 个像素，<b>细节越少越好</b>，线条太细缩小后会糊成一片。</li>
      <li>很多 AI 画不出真正的透明底。可以让它画在<b>纯绿色或纯白底</b>上，再用任意“在线抠图 / 去背景”工具把底色和中间去掉，存成 PNG。</li>
      <li>不是 68×66 也没关系，会自动拉伸到这个尺寸；所以最好一开始就让它画成正方形。</li>
      <li>上传后看右边“菜单”预览，不满意就换一张。</li></ul>` },
    fontai: { t: '用 AI 准备字体文件', b: `
      <p><b>先说清楚：</b>AI 画图工具<b>不能直接生成字体文件</b>（.ttf）。这里要的是一个真正的字体文件，里面必须有<b>全部英文大小写字母、数字和键盘上的常见符号</b>，缺字会被网页拒绝并告诉你缺哪个。下面两条路，推荐第一条。</p>
      <p><b>路线一（推荐）：让 AI 帮你找现成的免费字体</b></p>
      <pre class="prompt">推荐 5 款可以免费使用的开源英文字体（OFL 协议），风格是【圆润可爱 / 像素复古 / 科幻机械】。要求：笔画偏粗、数字清晰好认、适合显示在只有 16～30 像素高的小屏幕上。给出字体名字和 Google Fonts 上的下载地址。</pre>
      <p>下载后把里面的 .ttf 文件传上来就行（有多个粗细时选 Bold / 粗体）。</p>
      <p><b>路线二：让 AI 画一套字，再让 AI 打包成字体</b>（步骤多，效果看运气，我们没有实测过）</p>
      <p>① 先让画图 AI 出一张字符表：</p>
      <pre class="prompt">一张字体设计表，纯白背景、纯黑字，整齐的网格，每格一个字符，按顺序排列：A–Z、a–z、0–9，然后是 ! " # $ % & ' ( ) * + , - . / : ; &lt; = &gt; ? @ [ \\ ] ^ _ \` { | } ~。风格是【手写圆体 / 像素风】，所有字符大小一致、基线对齐、笔画粗细一致，不要任何装饰、阴影、渐变和多余文字。</pre>
      <p>② 再把这张图发给能运行代码的 AI 助手（ChatGPT、Claude 等），让它打包：</p>
      <pre class="prompt">我上传了一张字符表图片：白底黑字，按网格排列，顺序是 A–Z、a–z、0–9，然后是 ! " # $ % & ' ( ) * + , - . / : ; &lt; = &gt; ? @ [ \\ ] ^ _ \` { | } ~。请写并运行一个 Python 脚本：把每个格子里的字符切出来、转成矢量轮廓，用 fontTools 打包成一个 .ttf 字体文件；每个字符映射到对应的 ASCII 码，所有字符基线对齐，数字做成等宽，再加一个宽度约为字高三分之一的空格。做完把 .ttf 给我下载，并列出有没有哪个字符没切出来。</pre>
      <ul><li>AI 画的字符表经常<b>漏字、重复或顺序错</b>，打包前自己对一遍；缺的字可以让它补画。</li>
      <li>屏幕上的字很小，<b>花体、细线、复杂装饰</b>缩小后都会糊，越简单越粗越好。</li>
      <li>上传后看右边预览，再用“大小”滑块微调。</li></ul>` },
    font: { t: '更换字体', b: `
      <p><b>这是什么：</b>机器界面上的英文和数字（采样率、音量、菜单里的字……）用的是固件里自带的点阵字体，一共 5 套字号。这个功能把它们整套换成 K-ON 版，或者你上传的字体文件。</p>
      <p><b>怎么做的：</b>网页把你的字体按每套字号画成小点阵，塞进固件。为了不打乱排版，<b>行高保持官方原值</b>，字的大小会自动对齐到官方字体；特别宽的字体会被自动缩小一点。</p>
      <p><b>注意：</b></p>
      <ul><li>只换英文、数字和常见符号，<b>没有中文</b>。</li>
      <li>字很小（最小一套只有 16 像素高），<b>花体、细线字体</b>缩小后会糊；圆润、粗一点的字体效果最好。</li>
      <li>换完后个别地方的字可能比原来宽，在按钮里顶到边或显示不全。请在右边预览里把“主界面”和几页“菜单”都看一遍；预览不能代表每一个设置页。</li>
      <li>字体文件请确保你有权使用。</li></ul>` },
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

  // ---------- 图标 ----------
  const ICON_HINT = { m_input: '输入接口，比如一根插头或一个指向方框里的箭头', m_gain: '增益 / 微调，比如调音台推子', m_dcchg: '边用边充电，比如带闪电的电池', m_output: '输出接口，比如耳机或一个指向外面的箭头',
    m_lock: '按键锁，比如一把挂锁', m_mode: '升频模式，比如一段波形', m_lcdbl: '屏幕亮度，比如太阳或灯泡', m_lcdclose: '自动息屏，比如带叉号的显示器', m_autooff: '自动关机，比如电源键符号',
    m_bypbat: '电池旁路，比如一节电池', m_about: '关于本机，比如圆圈里的字母 i', m_bt: '蓝牙标志', m_vol: '音量，比如喇叭', m_lineout: '线路输出，比如一个音频插头',
    m_hpapsv: '耳放供电电压，比如圆圈里的字母 V', m_display: '显示样式，比如一台显示器', m_volknob: '音量旋钮，比如一个圆形旋钮',
    h_left: '向左的箭头', h_home: '小房子（Home）；这一格可以做成宽的，比如一小行 logo 字样', h_right: '向右的箭头',
    c_mid: '主界面底部正中间的小装饰，比如一只手、一个茶杯、一个音符', l_open: '打开的挂锁', l_shut: '锁上的挂锁',
    b_4: '横放的电池，4 格满电', b_3: '横放的电池，3 格电', b_2: '横放的电池，2 格电', b_1: '横放的电池，1 格电', b_0: '横放的空电池', b_chg: '横放的电池，里面有闪电（充电中）', b_chg2: '横放的电池，里面有闪电（充电中）' };
  const ICON_TARGET = { menu: [30, 30], head: [20, 20], home: [24, 18], lock: [20, 18], batt: [26, 20] };
  const PAGE_OF = { m_input: 0, m_gain: 0, m_dcchg: 0, m_output: 1, m_lock: 1, m_mode: 1, m_lcdbl: 2, m_lcdclose: 2, m_autooff: 2, m_bypbat: 3, m_about: 3, m_bt: 4, m_vol: 4, m_lineout: 4, m_hpapsv: 5, m_display: 5, m_volknob: 5 };
  const BATT_RED = [0xE625, 0xE627, 0xE626];           // 固件里这三个状态 (充电中两种、电量空) 用红色
  const iconBox = (s) => { const t = ICON_TARGET[s.font]; return [s.maxW ? 56 : t[0], t[1]]; };
  function iconOptions() {
    const o = {};
    for (const id of Object.keys(st.icons)) { const v = st.icons[id]; if (v === 'kon') o[id] = 'kon'; else if (v === 'own' && st.iconOwn[id]) o[id] = st.iconOwn[id]; }
    return o;
  }
  // 把任意图片变成单色图标: 有透明度就用透明度; 没有就按和背景的亮度差抠出形状
  function makeGlyph(src, tw, th) {
    const w = src.w, h = src.h, px = src.canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data, m = new Uint8ClampedArray(w * h);
    let hasA = false; for (let i = 3; i < px.length; i += 4) if (px[i] < 250) { hasA = true; break; }
    if (hasA) for (let i = 0; i < w * h; i++) m[i] = px[i * 4 + 3];
    else {
      const L = (i) => 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
      const bg = (L(0) + L(w - 1) + L((h - 1) * w) + L(w * h - 1)) / 4, inv = bg >= 128; let mx = 0;
      const d = new Float32Array(w * h); for (let i = 0; i < w * h; i++) { d[i] = inv ? bg - L(i) : L(i) - bg; if (d[i] > mx) mx = d[i]; }
      if (mx < 40) throw new Error('这张图几乎是一个颜色，分不出图形和背景。请用透明底 PNG，或者“黑底白图 / 白底黑图”');
      for (let i = 0; i < w * h; i++) m[i] = (d[i] - 12) * 255 / (mx - 12);
    }
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x] > 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) throw new Error('图里没有找到任何图形（整张都是透明或背景色）');
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    let c = document.createElement('canvas'); c.width = bw; c.height = bh;
    const id = new ImageData(bw, bh);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { const o = (y * bw + x) * 4; id.data[o] = id.data[o + 1] = id.data[o + 2] = 255; id.data[o + 3] = m[(y + y0) * w + x + x0]; }
    c.getContext('2d').putImageData(id, 0, 0);
    const k = Math.min(tw / bw, th / bh), nw = Math.max(1, Math.min(tw, Math.round(bw * k))), nh = Math.max(1, Math.min(th, Math.round(bh * k)));
    while (c.width > nw * 2 && c.height > nh * 2) {         // 一步步减半, 缩得更干净
      const n = document.createElement('canvas'); n.width = Math.ceil(c.width / 2); n.height = Math.ceil(c.height / 2);
      const g = n.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, n.width, n.height); c = n;
    }
    const f = document.createElement('canvas'); f.width = nw; f.height = nh;
    const g = f.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, nw, nh);
    const out = g.getImageData(0, 0, nw, nh).data, alpha = new Uint8Array(nw * nh); let ink = 0;
    for (let i = 0; i < nw * nh; i++) { alpha[i] = out[i * 4 + 3]; if (alpha[i] >= 24) ink++; }
    if (!ink) throw new Error('缩小到 ' + nw + '×' + nh + ' 以后什么都看不见了，线条太细。请换一张更粗、更简单的图');
    return { w: nw, h: nh, alpha };
  }
  // 同一行的官方 / K-ON / 自定义用同一个放大倍数, 这样大小可以直接比
  function thumbK(s) { const F = M.ICON_FONTS[s.font], mw = s.maxW || F.maxW, mh = F.maxH; return mw * 2 <= 72 && mh * 2 <= 44 ? 2 : 1; }
  function iconThumb(look, k) {
    const c = document.createElement('canvas'); c.width = look.w; c.height = look.h;
    const id = new ImageData(look.w, look.h); for (let i = 0; i < look.w * look.h; i++) { id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = 255; id.data[i * 4 + 3] = look.a[i]; }
    c.getContext('2d').putImageData(id, 0, 0);
    c.style.width = look.w * k + 'px'; c.style.height = look.h * k + 'px';
    return c;
  }
  function iconHelp(s) {
    const [tw, th] = iconBox(s), F = M.ICON_FONTS[s.font];
    dialog('图标：' + s.name, `
      <p><b>这一格的限制：</b>最大 <b>${s.maxW || F.maxW}×${F.maxH}</b> 像素，上传后会自动裁掉空白并缩到大约 ${tw}×${th}。图标是<b>单色</b>的：只取图里的“形状”，上什么颜色由机器决定（在“颜色”分区里调），彩色图上传后也只剩轮廓。</p>
      <p><b>用 AI 生成的话，提示词可以这样写：</b></p>
      <pre class="prompt">一个极简的纯白色图标，画的是：${ICON_HINT[s.id]}。纯黑色背景，${s.font === 'batt' || s.maxW ? '横向构图' : '正方形构图'}，图形居中并占满画面，线条很粗，扁平单色剪影风格，没有细小的细节，没有文字，没有渐变、阴影和立体效果</pre>
      <ul><li><b>越简单越好。</b>屏幕上只有 ${tw}×${th} 个像素左右，细线条和小细节缩小后会消失。</li>
      <li>最好是<b>透明底 PNG</b>；没有透明底也行，<b>黑底白图</b>或<b>白底黑图</b>都会自动识别。带花纹、渐变的背景不行。</li>
      <li>生成的图很大没关系，会自动缩小。上传后在右边预览里看效果，不满意点“换图”。</li>
      <li>想换主题就改“画的是：”后面那句，比如加上“像素风”“可爱圆润的风格”。</li></ul>`, false);
  }
  function setupIcons() {
    const box = $('iconRows'), file = $('iconFile'), cells = {}; let pending = null;
    const focus = (s) => {
      if (s.font === 'menu') { st.menuPage = PAGE_OF[s.id]; setView('menu'); } else if (s.font === 'head') setView('menu');
      else { if (s.font === 'batt') { st.battCp = s.cp; st.battRole = BATT_RED.includes(s.cp) ? 'battRed' : 'battNormal'; } if (s.font === 'lock') st.lockCp = s.cp; setView('home'); }
    };
    const sync = () => { for (const s of M.ICON_SLOTS) { const v = st.icons[s.id] || 'off', c = cells[s.id]; c.off.classList.toggle('on', v === 'off'); c.kon.classList.toggle('on', v === 'kon'); c.own.classList.toggle('on', v === 'own'); c.re.hidden = !st.iconOwn[s.id]; } setSum('icSum', Object.keys(st.icons).length, '个'); };
    const pick = (s, v) => { if (v === 'off') delete st.icons[s.id]; else st.icons[s.id] = v; sync(); focus(s); rebuild(); };
    const setAll = (v, group) => { for (const s of M.ICON_SLOTS) { if (group && s.group !== group) continue; if (v === 'kon' && !M.iconLook(s.id, 'kon')) continue; if (v === 'off') delete st.icons[s.id]; else st.icons[s.id] = v; } sync(); setView(group === '主界面' || group === '电池' ? 'home' : 'menu'); rebuild(); };
    const groups = []; for (const s of M.ICON_SLOTS) if (!groups.includes(s.group)) groups.push(s.group);
    for (const grp of groups) {
      const g = document.createElement('div'); g.className = 'icg';
      const t = document.createElement('div'); t.className = 'gt'; t.append(grp);
      g.append(t);
      for (const h of ['', '官方', 'K-ON!', '自定义']) { const d = document.createElement('div'); d.className = 'hd'; d.textContent = h; g.append(d); }
      for (const s of M.ICON_SLOTS.filter((x) => x.group === grp)) {
        const nm = document.createElement('div'); nm.className = 'nm'; const sp = document.createElement('span'); sp.textContent = s.name;
        const q = document.createElement('button'); q.className = 'q'; q.textContent = '?'; q.setAttribute('aria-label', s.name + '：AI 提示词怎么写'); q.onclick = () => iconHelp(s);
        const re = document.createElement('button'); re.className = 're'; re.textContent = '换图'; re.hidden = true; re.onclick = () => { pending = s; file.click(); };
        nm.append(sp, q, re);
        const mk = (label) => { const b = document.createElement('button'); b.className = 'icell'; b.setAttribute('aria-label', s.name + ' · ' + label); return b; };
        const off = mk('官方'), kon = mk('K-ON!'), own = mk('自定义'), kl = M.iconLook(s.id, 'kon');
        off.append(iconThumb(M.iconLook(s.id, 'off'), thumbK(s))); off.onclick = () => pick(s, 'off');
        if (kl) { kon.append(iconThumb(kl, thumbK(s))); kon.onclick = () => pick(s, 'kon'); } else { kon.textContent = '—'; kon.disabled = true; }
        own.textContent = '上传…'; own.onclick = () => { if (st.iconOwn[s.id]) pick(s, 'own'); else { pending = s; file.click(); } };
        cells[s.id] = { off, kon, own, re }; g.append(nm, off, kon, own);
      }
      box.append(g);
    }
    file.addEventListener('change', async () => {
      const x = file.files[0], s = pending; file.value = ''; pending = null; if (!x || !s) return;
      $('iconErr').textContent = '';
      try {
        const im = await loadImage(x), [tw, th] = iconBox(s), gl = makeGlyph(im, tw, th);
        st.iconOwn[s.id] = gl; cells[s.id].own.textContent = ''; cells[s.id].own.append(iconThumb({ w: gl.w, h: gl.h, a: gl.alpha }, thumbK(s)));
        pick(s, 'own');
      } catch (e) { $('iconErr').textContent = '“' + s.name + '”没有使用这张图：' + e.message; $('iconErr').scrollIntoView({ block: 'nearest' }); }
    });
    $('icAllOff').onclick = () => setAll('off'); $('icAllKon').onclick = () => setAll('kon');
    sync();
  }

  // ---------- 字体 ----------
  let fontSeq = 0;
  function renderFontSet(family, pct) {            // 用浏览器把字体画成 5 套字号的点阵; 行高和基线沿用官方值
    const out = {}, c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
    const REF = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
    for (const key of Object.keys(M.TEXT_FONTS)) {
      const f = new M.Font(M.base, M.TEXT_FONTS[key].addr), lh = f.lineHeight, bl = f.baseLine, capH = f.gd(f.map.get(72)).h;
      const face = (px) => px + 'px "' + family + '"';
      g.font = face(100); const mH = g.measureText('H').actualBoundingBoxAscent; if (!(mH > 5)) throw new Error('这个字体里没有英文字母，不能用');
      let px = 100 * capH / mH * pct / 100;
      g.font = face(px); const w = g.measureText(REF).width, lim = f.textWidth(REF) * 1.08 * pct / 100; if (w > lim) px *= lim / w;   // 比官方宽太多就缩一点, 免得按钮里放不下
      px = Math.max(5, Math.round(px * 4) / 4);
      const pad = lh, CW = lh * 4, top = lh; c.width = CW; c.height = lh * 3;
      g.font = face(px); g.textBaseline = 'alphabetic'; g.fillStyle = '#fff';
      const G = {};
      for (const [cp] of f.map) {
        if (cp > 0xFF) continue;
        const ch = String.fromCharCode(cp); g.clearRect(0, 0, CW, c.height); g.fillText(ch, pad, top + lh - bl);
        const d = g.getImageData(0, top, CW, lh).data;         // 只取行高以内的部分, 超出的自动裁掉
        let x0 = CW, x1 = -1, y0 = lh, y1 = -1;
        for (let y = 0; y < lh; y++) for (let x = 0; x < CW; x++) if (d[(y * CW + x) * 4 + 3] >= 17) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        const adv = Math.min(1024, Math.max(0, Math.round(g.measureText(ch).width * 16)));
        if (x1 < 0) { G[cp] = { adv, w: 0, h: 0, ox: 0, oy: 0, alpha: new Uint8Array(0) }; continue; }
        x0 = Math.max(x0, pad - 8); const gw = Math.min(x1 - x0 + 1, 64), gh = y1 - y0 + 1, alpha = new Uint8Array(gw * gh);
        for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) alpha[y * gw + x] = d[((y + y0) * CW + x + x0) * 4 + 3];
        G[cp] = { adv, w: gw, h: gh, ox: x0 - pad, oy: (lh - bl) - (y1 + 1), alpha };
      }
      out[key] = G;
    }
    return out;
  }
  function setupFont() {
    const upd = () => {
      $('fontErr').textContent = ''; st.fontSet = null;
      if (st.fontMode === 'file' && st.fontFamily) { try { st.fontSet = renderFontSet(st.fontFamily, +$('fontScale').value); } catch (e) { $('fontErr').textContent = '没有使用这个字体：' + e.message; } }
      $('fontScaleRow').hidden = !(st.fontMode === 'file' && st.fontFamily);
      rebuild();
    };
    document.querySelectorAll('input[name=font]').forEach((el) => el.addEventListener('change', async () => {
      const v = radio('font');
      if (v !== 'off' && st.fontMode === 'off' && !(await askRisk('font'))) { setRadio('font', 'off'); return; }
      st.fontMode = v; $('fontUp').hidden = v !== 'file'; upd();
    }));
    $('fontScale').addEventListener('input', () => { syncOutputs(); upd(); });
    bindDrop('fontDrop', 'fontFile', async (file) => {
      $('fontErr').textContent = ''; $('fontOk').textContent = '';
      try {
        if (file.size > 30 * 1024 * 1024) throw new Error('文件太大了（超过 30 MB）');
        if (!/\.(ttf|otf|woff2?)$/i.test(file.name)) throw new Error('请选 .ttf / .otf / .woff / .woff2 字体文件');
        const fam = 'mub5user' + (++fontSeq); let ff;
        try { ff = new FontFace(fam, await file.arrayBuffer()); await ff.load(); } catch (e) { throw new Error('浏览器读不了这个字体文件，可能已损坏或格式不支持'); }
        document.fonts.add(ff); st.fontFamily = fam; $('fontOk').textContent = '已载入：' + file.name; upd();
      } catch (e) { $('fontErr').textContent = '没有使用这个字体：' + e.message; }
    });
  }

  // ---------- 折叠分区 ----------
  function setupFolds() {
    document.querySelectorAll('.card.fold').forEach((card) => {
      const h = card.querySelector('h2'), w = document.createElement('div'), inner = document.createElement('div'); w.className = 'foldw'; inner.className = 'foldin';
      while (h.nextSibling) inner.appendChild(h.nextSibling);
      w.appendChild(inner); card.appendChild(w);
      const sum = document.createElement('span'); sum.className = 'sum'; sum.id = card.dataset.sum || ''; const ch = document.createElement('span'); ch.className = 'chev'; ch.textContent = '▾'; h.append(sum, ch);
      h.tabIndex = 0; h.setAttribute('role', 'button');
      const fade = document.createElement('div'); fade.className = 'foldfade'; const more = document.createElement('button'); more.type = 'button'; more.textContent = '展开全部 ▾'; fade.append(more); w.append(fade);
      const less = document.createElement('button'); less.type = 'button'; less.className = 'foldclose'; less.textContent = '收起 ▴'; inner.append(less);
      const fin = () => { if (card.classList.contains('open')) { w.style.maxHeight = 'none'; w.classList.add('done'); } };   // 动画结束 (或页面在后台没播动画) 后放开高度
      w.addEventListener('transitionend', (e) => { if (e.target === w) fin(); });
      const set = (open, quick) => {                     // 收起时露出开头一小段, 底部渐隐
        const was = card.classList.contains('open'); card.classList.toggle('open', open); h.setAttribute('aria-expanded', open); inner.inert = !open; w.classList.remove('done');
        if (quick) { w.style.maxHeight = open ? 'none' : ''; if (open) w.classList.add('done'); return; }
        if (open) { w.style.maxHeight = inner.scrollHeight + 'px'; setTimeout(fin, 450); }
        else if (was) { w.style.maxHeight = w.offsetHeight + 'px'; void w.offsetHeight; w.style.maxHeight = ''; }
      };
      const tog = () => set(!card.classList.contains('open'));
      h.addEventListener('click', tog); h.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tog(); } });
      fade.addEventListener('click', () => set(true));
      less.addEventListener('click', () => { set(false); card.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
      set(false, true);
    });
  }
  const setSum = (id, n, unit) => { const e = $(id); if (e) e.textContent = n ? '已改 ' + n + ' ' + unit : ''; };

  // ---------- 颜色 ----------
  const COLORS = [
    ['主界面', [['homeText', '主要文字', '采样率、音量数字、底部中间的图标'], ['homeAccent', '强调色', '“PCM/DSD” 字样、音量条、增益小方块'], ['track', '音量条底色', '音量条没填满的部分'], ['homeWhite', '其他白字', '左上角输入名（USB 等）、PO、M1、中间的“-”、右下角的锁']]],
    ['电池', [['battNormal', '平时', '用电池时的 4 格 / 3 格 / 2 格 / 1 格，以及接外部电源时的 “DC” 字样'], ['battFull', '充满', '接着电源且已充满时的满格电池'], ['battRed', '充电中 / 没电', '充电中的闪电电池、电量空的电池，开机画面上的充电图标也是它']]],
    ['设置菜单', [['tileBorder', '按钮边框', '没选中时的边框（选中时固定是白色）'], ['tileText', '按钮文字', '按钮里显示的当前设置值'], ['tileName', '按钮名字', '按钮下方的 Input、Gain 等名字'], ['headIcon', '顶栏图标', '每页最上面的 ‹ 、Home、›'], ['panelBorder', '面板边框', '各页面里大方框、弹窗的边框'], ['highlight', '选中高亮', '选项被选中时的底色']]],
    ['菜单图标', [['icon1', '图标 · 输入 / 输出类', 'Input、Output、BT'], ['icon2', '图标 · 声音类', 'Gain、Mode、FINE、VOL、Line out、HPA-PSV、VOL-Knob'], ['icon3', '图标 · 电源 / 电池类', 'DC-CHG、BYP-BAT、Auto off、Lock'], ['icon4', '图标 · 屏幕 / 系统类', 'LCD-B/L、LCD Close、Display、About']]],
    ['开机画面', [['bootText', '开机提示词', '']]],
  ];
  const KON_COLORS = { homeText: '#ffebb5', homeAccent: '#ade7e6', track: '#292821', panelBorder: '#6b2d4a', tileBorder: '#ff6dad', tileText: '#ff6dad', highlight: '#ff6dad', icon1: '#7bd7ff', icon2: '#cea2ff', icon3: '#8ce3b5', icon4: '#ffe38c', bootText: '#ffe38c' };
  const COLOR_VIEW = { homeText: 'home', homeAccent: 'home', track: 'home', bootText: 'boot', homeWhite: 'home', battNormal: 'home', battFull: 'home', battRed: 'home' };
  const BATT_SHOW = { battNormal: 0xE621, battFull: 0xE621, battRed: 0xE625 };   // 调电池颜色时预览里换成对应状态的图标
  function syncColors() {
    for (const role of Object.keys(M.COLOR_ROLES)) {
      const v = st.colors[role], row = $('c_' + role); if (!row) continue;
      row.querySelector('input').value = v || '#' + M.COLOR_ROLES[role];
      row.querySelector('.st').textContent = v ? v.toLowerCase() : '官方';
      row.querySelector('button').disabled = !v;
    }
    setSum('colSum', Object.keys(st.colors).length, '项');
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
        inp.addEventListener('input', () => { if (!/^#[0-9a-f]{6}$/i.test(inp.value)) return; st.colors[role] = inp.value; syncColors(); if (BATT_SHOW[role]) { st.battRole = role; st.battCp = BATT_SHOW[role]; } setView(COLOR_VIEW[role] || 'menu'); rebuild(); });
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
      const hw = C('homeWhite'); sc.text(fD, 'USB', 26, 11, hw);
      sc.center(F(0x08040A00), String.fromCharCode(st.battCp), 123, -64, C(st.battRole));
      sc.center(fB, 'PCM', -76, -20, C('homeAccent')); sc.center(fB, '-', -23, -22, hw); sc.center(fB, '44.1kHz', 49, -20, C('homeText'));
      sc.rect(30, 109, 230, 3, C('track')); sc.rect(30, 109, 138, 3, C('homeAccent')); sc.rect(165, 106, 7, 8, BLACK); sc.rect(166, 107, 5, 6, WHITE);
      sc.center(fD, '60', 125, 26, C('homeText'));
      const acc = C('homeAccent'); sc.canvas((c) => { c.fillStyle = 'rgb(' + acc.join(',') + ')'; rrect(c, 27, 140, 17, 17, 2); c.fill(); });
      sc.center(fD, 'H', -1, 0, BLACK, 35, 148);
      sc.center(fD, 'PO', -62, 65, hw);
      sc.center(F(0x0804BC64), '', 0, 5, C('homeText'), 160, 145);
      sc.center(fD, 'M1', 62, 65, hw);
      sc.center(F(0x08053E50), String.fromCharCode(st.lockCp), 125, 63, hw);
    } else if (st.view === 'menu') {
      const fI = F(0x08046F18), fC = F(0x0804D894), fH = F(0x0803F8F8), tb = C('tileBorder'), pb = C('panelBorder');
      const frame = r.dsc.frame ? M.imgToRGBA(d, r.dsc.frame) : null;
      // 顶栏三个小图标 + 下方大面板
      [[0x08031340, 32], [0x08031350, 160], [0x0803135C, 288]].forEach(([a, x]) => sc.center(fH, cpAt(d, a), 0, 0, C('headIcon'), x, 17));
      sc.canvas((c) => { c.strokeStyle = 'rgb(' + pb.join(',') + ')'; c.lineWidth = 2; c.strokeRect(1, 52, W - 2, H - 53); });
      MENU_PAGES[st.menuPage].forEach(([ia, name, grp, val], k) => {
        const cx = 160 + (k - 1) * 102, cy = 97, x0 = cx - 34, y0 = cy - 33, focus = k === 0;
        if (frame) sc.image(frame, x0, y0);
        if (!frame || focus) sc.canvas((c) => { c.strokeStyle = focus ? '#fff' : 'rgb(' + tb.join(',') + ')'; c.lineWidth = 2; rrect(c, x0 + 1, y0 + 1, 66, 64, frame ? 7 : 9); c.stroke(); });
        sc.center(fI, cpAt(d, ia), 0, -10, C(grp), cx, cy); sc.center(fD, val, 0, 20, C('tileText'), cx, cy);
        sc.center(fC, name, 0, 0, C('tileName'), cx, 145);
      });
    } else if (st.view === 'boot') {
      const im = M.imgToRGBA(d, r.dsc.boot); sc.image(im, W / 2 - (im.w >> 1), 85 + M.bootLogoY(d) - (im.h >> 1));
      const t = M.decodeBranch(d, M.A.site_boot_text).target;
      const sa = t === M.A.label_set_text ? M.A.boot_text : new DataView(d.buffer).getUint32(t + 8 - M.B, true);
      sc.center(fD, cstr(d, sa), 0, 30, C('bootText'));
    } else {
      const bt = M.decodeBranch(d, M.A.site_bye_text).target, bye = cstr(d, bt === M.A.label_set_text ? M.A.bye_text : new DataView(d.buffer).getUint32(bt + 8 - M.B, true));
      if (r.dsc.bye) { const im = M.imgToRGBA(d, r.dsc.bye); sc.image(im, W / 2 - (im.w >> 1), 65 - (im.h >> 1)); sc.center(fB, bye, 0, 30, WHITE); }
      else sc.center(fB, bye, 0, 0, WHITE);
    }
    g.putImageData(new ImageData(sc.p, W, H), 0, 0);
  }

  // ---------- 生成 ----------
  function options() {
    const o = { icons: iconOptions(), modes4: st.modes4, sp: st.sp, lcdMs: st.lcd, colors: Object.assign({}, st.colors) };
    if (st.wallPix) o.wallpaper = st.wallPix;
    if (st.frameMode !== 'none') { if (!st.framePix) throw new Error('边框：还没有选边框图'); o.frame = st.framePix; }
    if (st.bootMode === 'file') { if (!st.bootImg) throw new Error('开机画面：选了“换成我的图”，但还没有可用的图片'); o.bootImg = st.bootImg; }
    if (st.shutMode === 'boot') o.shutImg = 'boot';
    else if (st.shutMode === 'file') { if (!st.shutImg) throw new Error('关机画面：选了“单独上传”，但还没有可用的图片'); o.shutImg = st.shutImg; }
    if (st.fontMode === 'kon') o.font = 'kon'; else if (st.fontMode === 'file') { if (!st.fontSet) throw new Error('字体：选了“上传字体文件”，但还没有可用的字体'); o.font = st.fontSet; }
    { const t = $('byeText').value, e = M.checkByeText(t); if (e) throw new Error('关机文字：' + e); if (t !== M.BYE_OFFICIAL) o.byeText = t; }
    { const t = $('bootText').value, e = M.checkBootText(t); if (e) throw new Error('开机提示词：' + e); if (t !== OFFICIAL_TEXT) o.bootText = t; }
    if ($('bootCenter').checked) o.bootCenter = true;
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
      '<p>此工具永久免费、开源。如果能帮助到你，欢迎请作者喝杯奶茶 :)</p>' +
      '<img class="zs" src="zanshang.jpg" alt="TwinIsland 的微信赞赏码" width="260" height="260">', false);
  }

  // ---------- 控件 ----------
  const radio = (name) => document.querySelector('input[name=' + name + ']:checked').value;
  const setRadio = (name, v) => { document.querySelector('input[name=' + name + '][value="' + v + '"]').checked = true; };
  function syncOutputs() {
    $('wallZoomO').textContent = (+$('wallZoom').value / 100).toFixed(1) + '×'; $('wallDimO').textContent = $('wallDim').value + '%'; $('wallBlurO').textContent = $('wallBlur').value;
    $('frameLineO').textContent = $('frameLine').value; $('frameFillO').textContent = $('frameFill').value + '%';
    $('bootScaleO').textContent = $('bootScale').value + '%'; $('shutScaleO').textContent = $('shutScale').value + '%'; $('fontScaleO').textContent = $('fontScale').value + '%';
  }
  function syncText() {
    const t = $('bootText').value, e = M.checkBootText(t);
    $('textErr').textContent = e || '';
    $('bootCenterWarn').hidden = !($('bootCenter').checked && t.length > 0);
    { const b = $('byeText').value, be = M.checkByeText(b); $('byeErr').textContent = be || '';
      $('byeInfo').textContent = b.length + ' / ' + M.BYE_MAX + ' 个字符，宽 ' + M.fontBig.textWidth(b) + ' / ' + M.TEXT_MAX_PX + ' 像素' + (b.length === 0 ? '（留空 = 不显示文字）' : b === M.BYE_OFFICIAL ? '（官方原文）' : ''); }
    $('textInfo').textContent = t.length + ' / ' + M.TEXT_MAX + ' 个字符，宽 ' + M.fontText.textWidth(t) + ' / ' + M.TEXT_MAX_PX + ' 像素' + (t.length === 0 ? '（留空 = 不显示文字）' : t === OFFICIAL_TEXT ? '（官方原文）' : '');
  }
  function setup() {
    setupFolds(); setupWall(); setupLogo('boot'); setupLogo('shut'); setupColors();
    setupIcons(); setupFont();
    $('byeText').addEventListener('input', () => { syncText(); setView('shut'); rebuild(); });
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
    $('bootCenter').addEventListener('change', () => { syncText(); setView('boot'); rebuild(); });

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
    document.querySelectorAll('button.q[data-help]').forEach((b) => b.addEventListener('click', () => { const h = HELP[b.dataset.help]; dialog(h.t, h.b, false); }));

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
      bs.textContent = '✓ SHA-256校验通过'; bs.className = 'ok';
      st.ready = true; setup(); rebuild();
    } catch (e) {
      bs.textContent = '✗ 无法使用：' + e.message; bs.className = 'bad';
      $('status').innerHTML = '<p class="bad">网页文件不完整或已损坏，无法生成固件。请重新获取 editor 文件夹。</p>';
      console.error(e);
    }
  })();
})();
