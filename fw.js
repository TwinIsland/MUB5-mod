/* MUB5 固件补丁引擎 —— 纯逻辑, 不碰 DOM (浏览器和 node 都能跑)。
 * 基于官方 MUB5-V2.6H1。所有写入都先核对原字节, 生成后再整体自检一遍, 任何一步对不上就抛错, 不产出固件。 */
(function (root) {
  'use strict';
  const B = 0x08000000;
  const FLASH_END = 0x08100000;      // STM32F405RG: 1 MB
  const SIZE_CAP = 0x080C0000;       // 自己再留一道保险: 固件不超过 768 KB
  const SCR_W = 320, SCR_H = 170;
  const TILE_W = 68, TILE_H = 66;
  const LOGO_MAX_W = 300, LOGO_MAX_H = 64;
  const SP_OFFICIAL = 0x20016580, SP_MAX = 0x20020000;
  const TEXT_INPLACE_MAX = 27, TEXT_MAX = 48, TEXT_MAX_PX = 300;
  const LCD_CHOICES = [120, 50, 20, 10];
  // 可换色的分组: 官方默认色 (预览用)
  const COLOR_ROLES = { homeText: 'ffffff', homeAccent: 'ffffff', track: '111111', panelBorder: '2a2a2a', tileBorder: '2a2a2a', tileText: 'ffffff',
    highlight: '393434', icon1: 'ffffff', icon2: 'ffffff', icon3: 'ffffff', icon4: 'ffffff', bootText: 'ffffff' };
  const COLOR_NAMES = { homeText: '主界面文字', homeAccent: '主界面强调色', track: '音量条底色', panelBorder: '面板边框', tileBorder: '按钮边框', tileText: '按钮文字', highlight: '选中高亮', icon1: '图标(输入/输出)', icon2: '图标(声音)', icon3: '图标(电源/电池)', icon4: '图标(屏幕/系统)', bootText: '开机提示词' };
  // '#rrggbb' -> 固件里的 16 位颜色值 (RGB565, 高低字节对调)
  function color16(hexStr) {
    const v = parseInt(hexStr.replace('#', ''), 16), r = ((v >> 16) * 31 + 127) / 255 | 0, g = (((v >> 8) & 255) * 63 + 127) / 255 | 0, b = ((v & 255) * 31 + 127) / 255 | 0;
    const c = (r << 11) | (g << 5) | b; return ((c & 0xff) << 8) | (c >> 8);
  }
  function rgbOf16(sw) { const c = ((sw & 0xff) << 8) | (sw >> 8); return [Math.round((c >> 11) * 255 / 31), Math.round(((c >> 5) & 63) * 255 / 63), Math.round((c & 31) * 255 / 31)]; }
  function movwR0(imm) { const h1 = 0xF240 | (((imm >> 11) & 1) << 10) | (imm >> 12), h2 = (((imm >> 8) & 7) << 12) | (imm & 0xff); return [h1 & 0xff, h1 >> 8, h2 & 0xff, h2 >> 8]; }
  function colorPatch(imm, n) { const b = movwR0(imm); for (let i = 4; i < n; i += 2) b.push(0x00, 0xBF); return b; }
  // 读出成品固件里某个分组实际会用的颜色 [r,g,b]
  function colorOf(bin, role) {
    const sites = api.DATA.colors[role], [o, h] = sites[0], orig = hexToBytes(h);
    let same = true; for (let i = 0; i < orig.length; i++) if (bin[o + i] !== orig[i]) { same = false; break; }
    if (same) { const v = parseInt(COLOR_ROLES[role], 16); return [v >> 16, (v >> 8) & 255, v & 255]; }
    const h1 = bin[o] | (bin[o + 1] << 8), h2 = bin[o + 2] | (bin[o + 3] << 8);
    return rgbOf16(((h1 & 0xf) << 12) | (((h1 >> 10) & 1) << 11) | (((h2 >> 12) & 7) << 8) | (h2 & 0xff));
  }

  // ---- 官方固件里的地址 (全部反汇编核对过) ----
  const A = {
    label_set_text: 0x0801E538, img_create: 0x0801C60C, img_set_src: 0x0801CFE4,
    set_align: 0x08022B86, set_y: 0x080231EE, style_text_font: 0x08023164,
    style_bg_opa: 0x08022FD6, style_bg_img_src: 0x08022FCC, style_border_opa: 0x08022FF8, style_radius: 0x080230EE,
    site_home_bg: 0x0802C392,          // 主界面: bl style_bg_opa
    site_boot_text: 0x0802CEC4,        // 开机页: bl label_set_text
    boot_text: 0x0802CF10, boot_text_room: 28,
    lit_boot_logo: 0x0802CF08, logo_dsc: 0x0803EE48,
    site_bye_font: 0x08033936,         // 关机页: bl style_text_font
    ram_bye_screen: 0x200006A4, ram_bye_label: 0x200006A8,
    sp0: 0x08000000, sp1: 0x0800019C,
    lcd0: 0x0800446C, lcd1: 0x0800447C,
    font_text: 0x08051524, font_big: 0x0804BB48, font_menu_icon: 0x08046F18,
    tile_sites: [0x802d4f2, 0x802d658, 0x802d7ca, 0x802e61c, 0x802e782, 0x802e8f0, 0x802f50a, 0x802f66a, 0x802f7c2,
      0x802ff94, 0x80300fa, 0x803026a, 0x803146c, 0x80315cc, 0x803173e, 0x803332a, 0x8033492, 0x80335f2],
  };

  function fail(msg) { const e = new Error(msg); e.isValidation = true; throw e; }
  function need(cond, msg) { if (!cond) fail(msg); }
  const hex = (v, n) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(n || 8, '0');

  function b64ToBytes(s) {
    if (typeof atob === 'function') { const t = atob(s); const u = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i); return u; }
    return new Uint8Array(Buffer.from(s, 'base64'));
  }
  const hexToBytes = (s) => { const u = new Uint8Array(s.length / 2); for (let i = 0; i < u.length; i++) u[i] = parseInt(s.substr(i * 2, 2), 16); return u; };

  // ---- Thumb-2 BL / B.W 编码与解码 ----
  function branch(from, to, link) {
    const off = to - (from + 4);
    need((off & 1) === 0 && off >= -(1 << 24) && off < (1 << 24), '内部错误: 跳转超出范围');
    const S = (off >> 24) & 1, I1 = (off >> 23) & 1, I2 = (off >> 22) & 1;
    const imm10 = (off >> 12) & 0x3ff, imm11 = (off >> 1) & 0x7ff;
    const J1 = (~(I1 ^ S)) & 1, J2 = (~(I2 ^ S)) & 1;
    const h1 = 0xF000 | (S << 10) | imm10, h2 = (link ? 0xD000 : 0x9000) | (J1 << 13) | (J2 << 11) | imm11;
    return [h1 & 0xff, h1 >> 8, h2 & 0xff, h2 >> 8];
  }
  function decodeBranch(d, addr) {           // -> {link, target} 或 null
    const o = addr - B, h1 = d[o] | (d[o + 1] << 8), h2 = d[o + 2] | (d[o + 3] << 8);
    if ((h1 & 0xF800) !== 0xF000 || (h2 & 0x9000) !== 0x9000) return null;
    const S = (h1 >> 10) & 1, J1 = (h2 >> 13) & 1, J2 = (h2 >> 11) & 1;
    const I1 = (~(J1 ^ S)) & 1, I2 = (~(J2 ^ S)) & 1;
    let off = (S << 24) | (I1 << 23) | (I2 << 22) | ((h1 & 0x3ff) << 12) | ((h2 & 0x7ff) << 1);
    if (S) off -= (1 << 25);
    return { link: (h2 & 0x4000) !== 0, target: addr + 4 + off };
  }

  // ---- LVGL v8 字体读取 (和 working/tools/lvfont.py 一致) ----
  class Font {
    constructor(d, addr) {
      this.d = d; const dv = this.dv = new DataView(d.buffer, d.byteOffset, d.byteLength); const fo = addr - B;
      this.lineHeight = dv.getInt16(fo + 8, true); this.baseLine = dv.getInt16(fo + 10, true);
      const o = this.dsco = dv.getUint32(fo + 16, true) - B;
      this.bitmap = dv.getUint32(o, true); this.glyphDsc = dv.getUint32(o + 4, true); this.cmaps = dv.getUint32(o + 8, true);
      const bits = dv.getUint16(o + 18, true);
      this.cmapNum = bits & 0x1ff; this.bpp = (bits >> 9) & 0xf; this.fmt = (bits >> 14) & 3;
      this.map = new Map(); this.cm = [];
      for (let i = 0; i < this.cmapNum; i++) {
        const c = this.cmaps - B + i * 20;
        const m = { off: c, start: dv.getUint32(c, true), len: dv.getUint16(c + 4, true), gid: dv.getUint16(c + 6, true),
          ul: dv.getUint32(c + 8, true), ol: dv.getUint32(c + 12, true), ll: dv.getUint16(c + 16, true), type: d[c + 18] };
        this.cm.push(m);
        if (m.type === 2) for (let k = 0; k < m.len; k++) this.map.set(m.start + k, m.gid + k);
        else if (m.type === 1 || m.type === 3) for (let k = 0; k < m.ll; k++) {
          const u = dv.getUint16(m.ul - B + 2 * k, true);
          this.map.set(m.start + u, m.type === 3 ? m.gid + k : m.gid + dv.getUint16(m.ol - B + 2 * k, true));
        } else for (let k = 0; k < m.len; k++) this.map.set(m.start + k, m.gid + d[m.ol - B + k]);
      }
    }
    gd(g) { const o = this.glyphDsc - B + g * 16, dv = this.dv;
      return { idx: dv.getUint32(o, true), adv: dv.getUint32(o + 4, true), w: dv.getUint16(o + 8, true), h: dv.getUint16(o + 10, true), ox: dv.getInt16(o + 12, true), oy: dv.getInt16(o + 14, true) }; }
    has(cp) { return this.map.has(cp); }
    adv(cp) { return (this.gd(this.map.get(cp)).adv + 8) >> 4; }
    textWidth(s) { let w = 0; for (const ch of s) { const cp = ch.codePointAt(0); if (this.has(cp)) w += this.adv(cp); } return w; }
    alpha(g) {                                   // 返回 {q, a: Uint8Array(w*h) 0..255}
      const q = this.gd(g), n = q.w * q.h, a = new Uint8Array(n), bpp = this.bpp, max = (1 << bpp) - 1, o = this.bitmap - B + q.idx;
      if (this.fmt !== 0) return { q, a };
      for (let i = 0, bit = 0; i < n; i++, bit += bpp) a[i] = Math.floor(((this.d[o + (bit >> 3)] >> (8 - bpp - (bit & 7))) & max) * 255 / max);
      return { q, a };
    }
  }

  // ---- 图片描述符 lv_img_dsc_t ----
  function imgHeader(cf, w, h) { return (cf | (w << 10) | (h << 21)) >>> 0; }
  function readImg(d, dscAddr) {
    const dv = new DataView(d.buffer, d.byteOffset, d.byteLength), o = dscAddr - B;
    const hd = dv.getUint32(o, true);
    return { cf: hd & 0x1f, w: (hd >> 10) & 0x7ff, h: (hd >>> 21) & 0x7ff, size: dv.getUint32(o + 4, true), data: dv.getUint32(o + 8, true) };
  }
  function imgToRGBA(d, dscAddr) {               // 解码成 RGBA (预览用, 直接读成品固件)
    const im = readImg(d, dscAddr), bpp = im.cf === 5 ? 3 : 2, n = im.w * im.h, out = new Uint8ClampedArray(n * 4);
    for (let i = 0, o = im.data - B; i < n; i++, o += bpp) {
      const v = (d[o] << 8) | d[o + 1];
      out[i * 4] = Math.round((v >> 11) * 255 / 31); out[i * 4 + 1] = Math.round(((v >> 5) & 63) * 255 / 63); out[i * 4 + 2] = Math.round((v & 31) * 255 / 31);
      out[i * 4 + 3] = bpp === 3 ? d[o + 2] : 255;
    }
    return { w: im.w, h: im.h, rgba: out };
  }
  // RGBA -> 固件像素 (RGB565 高字节在前; alpha=true 时每像素 3 字节)
  function encodePixels(rgba, w, h, alpha) {
    need(rgba.length === w * h * 4, '内部错误: 像素数量不对');
    const bpp = alpha ? 3 : 2, out = new Uint8Array(w * h * bpp);
    for (let i = 0, o = 0; i < w * h; i++, o += bpp) {
      const r = (rgba[i * 4] * 31 + 127) / 255 | 0, g = (rgba[i * 4 + 1] * 63 + 127) / 255 | 0, b = (rgba[i * 4 + 2] * 31 + 127) / 255 | 0;
      const v = (r << 11) | (g << 5) | b;
      out[o] = v >> 8; out[o + 1] = v & 0xff; if (alpha) out[o + 2] = rgba[i * 4 + 3];
    }
    return out;
  }

  // ---- Intel HEX ----
  function toHex(data, tail) {
    const rec = (addr, t, bytes) => {
      let sum = bytes.length + (addr >> 8) + (addr & 0xff) + t, s = '';
      for (const x of bytes) { sum += x; s += x.toString(16).padStart(2, '0'); }
      return (':' + bytes.length.toString(16).padStart(2, '0') + addr.toString(16).padStart(4, '0') + t.toString(16).padStart(2, '0') + s + ((-sum) & 0xff).toString(16).padStart(2, '0')).toUpperCase();
    };
    const out = []; let cur = -1;
    for (let o = 0; o < data.length; o += 16) {
      const a = B + o;
      if ((a >>> 16) !== cur) { cur = a >>> 16; out.push(rec(0, 4, [cur >> 8, cur & 0xff])); }
      out.push(rec(a & 0xffff, 0, data.subarray(o, Math.min(o + 16, data.length))));
    }
    for (const t of tail) out.push(t);
    out.push(':00000001FF');
    return out.join('\r\n') + '\r\n';
  }
  function parseHex(text) {
    let base = 0, lo = Infinity, hi = -1; const chunks = [];
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim(); if (!line) continue;
      need(line[0] === ':' && /^[0-9A-Fa-f]+$/.test(line.slice(1)) && line.length % 2 === 1, 'HEX 行格式错误');
      const b = hexToBytes(line.slice(1)); let sum = 0; for (const x of b) sum += x;
      need((sum & 0xff) === 0 && b.length === b[0] + 5, 'HEX 校验和错误');
      const addr = (b[1] << 8) | b[2], t = b[3];
      if (t === 0) { const a = base + addr; chunks.push([a, b.subarray(4, 4 + b[0])]); lo = Math.min(lo, a); hi = Math.max(hi, a + b[0]); }
      else if (t === 4) base = (((b[4] << 8) | b[5]) << 16) >>> 0;
    }
    const d = new Uint8Array(hi - lo); let n = 0;
    for (const [a, c] of chunks) { d.set(c, a - lo); n += c.length; }
    need(n === d.length, 'HEX 数据不连续');
    return { lo, data: d };
  }

  // ---- 载入并核对内嵌的官方固件 ----
  let BASE = null, FONT_TEXT = null;
  async function sha256(u8) {
    if (root.crypto && root.crypto.subtle) { const h = await root.crypto.subtle.digest('SHA-256', u8); return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, '0')).join(''); }
    if (typeof require === 'function') { try { return require('crypto').createHash('sha256').update(u8).digest('hex'); } catch (e) { /* 往下走 */ } }
    return sha256js(u8);
  }
  function sha256js(u8) {                        // 备用: 某些浏览器从本地文件打开时没有 crypto.subtle
    const K = new Uint32Array(64); { let n = 0; for (let c = 2; n < 64; c++) { let p = true; for (let i = 2; i * i <= c; i++) if (c % i === 0) { p = false; break; } if (p) K[n++] = (Math.cbrt(c) % 1) * 4294967296; } }
    const Hs = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const L = u8.length, N = ((L + 9 + 63) >> 6) << 6, m = new Uint8Array(N); m.set(u8); m[L] = 0x80;
    const mv = new DataView(m.buffer); mv.setUint32(N - 8, Math.floor(L / 536870912)); mv.setUint32(N - 4, (L << 3) >>> 0);
    const w = new Uint32Array(64), rr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let o = 0; o < N; o += 64) {
      for (let i = 0; i < 16; i++) w[i] = mv.getUint32(o + i * 4);
      for (let i = 16; i < 64; i++) { const a = w[i - 15], b = w[i - 2]; w[i] = (w[i - 16] + (rr(a, 7) ^ rr(a, 18) ^ (a >>> 3)) + w[i - 7] + (rr(b, 17) ^ rr(b, 19) ^ (b >>> 10))) >>> 0; }
      let [a, b, c, d, e, f, g, h] = Hs;
      for (let i = 0; i < 64; i++) {
        const t1 = (h + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0, t2 = ((rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      Hs[0] += a; Hs[1] += b; Hs[2] += c; Hs[3] += d; Hs[4] += e; Hs[5] += f; Hs[6] += g; Hs[7] += h;
    }
    return [...Hs].map(x => x.toString(16).padStart(8, '0')).join('');
  }
  async function init(DATA) {
    const d = b64ToBytes(DATA.baseB64);
    need(d.length === DATA.baseLen && d.length === 0x544D8, '内嵌的官方固件长度不对');
    const h = await sha256(d);
    need(h === DATA.baseSha256, '内嵌的官方固件校验失败 (文件损坏?)');
    BASE = d; FONT_TEXT = new Font(d, A.font_text);
    api.DATA = DATA;
    return { len: d.length, sha256: h };
  }

  // ---- 开机提示词检查 (返回错误文字, 没问题返回 null) ----
  function checkBootText(s) {
    if (typeof s !== 'string') return '提示词必须是文字';
    for (const ch of s) { const c = ch.codePointAt(0); if (c < 0x20 || c > 0x7E) return '只能用英文字母、数字和常见符号 (不支持中文/emoji/换行)：“' + ch + '” 不行'; if (!FONT_TEXT.has(c)) return '字体里没有字符 “' + ch + '”'; }
    if (s.length > TEXT_MAX) return '最多 ' + TEXT_MAX + ' 个字符 (现在 ' + s.length + ')';
    const w = FONT_TEXT.textWidth(s);
    if (w > TEXT_MAX_PX) return '太宽了：这行字有 ' + w + ' 像素，屏幕上最多放 ' + TEXT_MAX_PX + ' 像素';
    return null;
  }

  // ---- 生成固件 ----
  function build(opt) {
    need(BASE, '官方固件还没载入');
    opt = opt || {};
    const DATA = api.DATA, base = BASE;
    let buf = new Uint8Array(0x100000); buf.set(base); let end = base.length;
    const dv = new DataView(buf.buffer);
    const touched = [];                      // [偏移, 长度] 所有改动过的原固件区间
    const notes = [];
    const u32 = (addr) => dv.getUint32(addr - B, true);
    function patch(addr, bytes, why) {       // 改原固件里的字节
      const o = addr - B; need(o >= 0 && o + bytes.length <= base.length, '内部错误: 补丁越界 ' + why);
      buf.set(bytes, o); touched.push([o, bytes.length]);
    }
    function expectBytes(addr, bytes, why) { const o = addr - B; for (let i = 0; i < bytes.length; i++) need(buf[o + i] === bytes[i], '固件核对失败: ' + why + ' @' + hex(addr)); }
    function expectCall(addr, target, why) { const b = decodeBranch(buf, addr); need(b && b.link && b.target === target, '固件核对失败: ' + why + ' @' + hex(addr)); }
    function hookCall(addr, oldTarget, newTarget, why) { expectCall(addr, oldTarget, why); patch(addr, branch(addr, newTarget, true), why); }
    function align4() { while (end & 3) buf[end++] = 0; }
    function append(bytes) { align4(); const a = B + end; need(a + bytes.length <= SIZE_CAP, '固件太大了, 放不下'); buf.set(bytes, end); end += bytes.length; return a; }
    const le32 = (v) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
    function appendImage(pix, w, h, alpha) {
      const bpp = alpha ? 3 : 2;
      need(pix instanceof Uint8Array && Number.isInteger(w) && Number.isInteger(h) && w >= 1 && h >= 1 && w <= 2047 && h <= 2047 && pix.length === w * h * bpp, '内部错误: 图片数据尺寸不对');
      const data = append(pix);
      return append([...le32(imgHeader(alpha ? 5 : 4, w, h)), ...le32(pix.length), ...le32(data)]);
    }
    function code(items) {                   // items: 数字=16位指令字, {bl:地址}, {bw:地址}, {lit:32位}
      align4(); const start = B + end; let size = 0;
      for (const it of items) size += typeof it === 'number' ? 2 : 4;
      need(start + size <= SIZE_CAP, '固件太大了, 放不下');
      let a = start;
      for (const it of items) {
        let bytes;
        if (typeof it === 'number') bytes = [it & 0xff, it >> 8];
        else if ('bl' in it) bytes = branch(a, it.bl, true);
        else if ('bw' in it) bytes = branch(a, it.bw, false);
        else { need((a & 3) === 0, '内部错误: 常量没对齐'); bytes = le32(it.lit >>> 0); }
        buf.set(bytes, a - B); a += bytes.length;
      }
      end = a - B; return start;
    }

    // 1) 壁纸: 主界面背景图 320x170, 不透明
    let wallDsc = 0;
    if (opt.wallpaper) {
      need(opt.wallpaper instanceof Uint8Array && opt.wallpaper.length === SCR_W * SCR_H * 2, '壁纸数据必须正好是 320×170');
      wallDsc = appendImage(opt.wallpaper, SCR_W, SCR_H, false);
      const hook = code([0xB510, 0x4604, { bl: A.style_bg_opa }, 0x4620, 0x4902, 0x2200, { bl: A.style_bg_img_src }, 0xBD10, { lit: wallDsc }]);
      hookCall(A.site_home_bg, A.style_bg_opa, hook, '主界面背景');
      notes.push('壁纸 320×170 → ' + hex(wallDsc));
    }

    // 2) 图标边框: 菜单按钮背景图 68x66, 带透明度
    let frameDsc = 0;
    if (opt.frame) {
      need(opt.frame instanceof Uint8Array && opt.frame.length === TILE_W * TILE_H * 3, '边框图必须正好是 68×66');
      frameDsc = appendImage(opt.frame, TILE_W, TILE_H, true);
      const hook = code([0xB510, 0x4604, { bl: A.style_border_opa }, 0x4620, 0x2100, 0x2200, { bl: A.style_border_opa },
        0x4620, 0x2108, 0x2200, { bl: A.style_radius }, 0x4620, 0x4902, 0x2200, { bl: A.style_bg_img_src }, 0xBD10, { lit: frameDsc }]);
      for (const s of A.tile_sites) hookCall(s, A.style_border_opa, hook, '菜单按钮边框');
      notes.push('图标边框 68×66 → ' + hex(frameDsc) + ' (' + A.tile_sites.length + ' 个按钮)');
    }

    // 3) 菜单图标换成 K-ON 版
    if (opt.icons) {
      const P = DATA.icons, f = new Font(buf, B + P.font); const cm = f.cm[0];
      need(f.cmapNum === 1 && cm.type === 3 && f.bpp === 4 && f.bitmap - B === P.r0, '固件核对失败: 图标字体结构');
      const region = b64ToBytes(P.region);
      need(P.r0 + region.length === f.glyphDsc - B + 16 * 19 && P.r0 + region.length === cm.ul - B, '固件核对失败: 图标字体范围');
      patch(B + P.r0, region, '菜单图标位图');
      const tab = P.tab.map(r => r.slice());
      for (const e of P.extra) {
        const q = tab[e.g], bmp = b64ToBytes(e.bmp);
        need(bmp.length === ((q[2] * q[3] * 4 + 7) >> 3), '内部错误: 图标位图长度');
        q[0] = append(bmp) - f.bitmap;
      }
      const tb = new Uint8Array(tab.length * 16), tv = new DataView(tb.buffer);
      tab.forEach((q, i) => {
        need(q[0] >= 0 && f.bitmap + q[0] + ((q[2] * q[3] * 4 + 7) >> 3) <= B + end, '内部错误: 图标位图越界');
        tv.setUint32(i * 16, q[0], true); tv.setUint32(i * 16 + 4, q[1], true); tv.setUint16(i * 16 + 8, q[2], true);
        tv.setUint16(i * 16 + 10, q[3], true); tv.setInt16(i * 16 + 12, q[4], true); tv.setInt16(i * 16 + 14, q[5], true);
      });
      const gdAddr = append(tb);
      need(P.ul.length + 1 === tab.length, '内部错误: 图标码点数量');
      const ub = new Uint8Array(P.ul.length * 2); P.ul.forEach((u, i) => { ub[i * 2] = u & 0xff; ub[i * 2 + 1] = u >> 8; });
      const ulAddr = append(ub);
      patch(B + f.dsco + 4, le32(gdAddr), '图标字形表指针');
      patch(B + cm.off + 4, [P.rangeLen & 0xff, P.rangeLen >> 8], '图标码点范围');
      patch(B + cm.off + 8, le32(ulAddr), '图标码点表指针');
      patch(B + cm.off + 16, [P.ul.length & 0xff, P.ul.length >> 8], '图标码点数量');
      for (const [o, oldH, newH] of P.strs) { expectBytes(B + o, hexToBytes(oldH), '菜单图标字符'); patch(B + o, hexToBytes(newH), '菜单图标字符'); }
      notes.push('菜单图标换成 K-ON 版 (' + (tab.length - 1) + ' 个)');
    }

    // 4) 开机图 / 关机图
    function checkLogo(im, what) {
      need(im && im.data instanceof Uint8Array && Number.isInteger(im.w) && Number.isInteger(im.h), what + '数据无效');
      need(im.w >= 1 && im.h >= 1 && im.w <= LOGO_MAX_W && im.h <= LOGO_MAX_H, what + '尺寸超出 ' + LOGO_MAX_W + '×' + LOGO_MAX_H);
      need(im.data.length === im.w * im.h * 3, what + '数据长度不对');
    }
    need(u32(A.lit_boot_logo) === A.logo_dsc, '固件核对失败: 开机 logo 指针');
    let bootDsc = A.logo_dsc;
    if (opt.bootImg) {
      checkLogo(opt.bootImg, '开机图');
      bootDsc = appendImage(opt.bootImg.data, opt.bootImg.w, opt.bootImg.h, true);
      patch(A.lit_boot_logo, le32(bootDsc), '开机图指针');
      notes.push('开机图 ' + opt.bootImg.w + '×' + opt.bootImg.h + ' → ' + hex(bootDsc));
    }
    let byeDsc = 0;
    if (opt.shutImg) {
      if (opt.shutImg === 'boot') byeDsc = bootDsc;
      else { checkLogo(opt.shutImg, '关机图'); byeDsc = appendImage(opt.shutImg.data, opt.shutImg.w, opt.shutImg.h, true); }
      const hook = code([0xB510, { bl: A.style_text_font }, 0x480B, 0x6800, 0x211E, { bl: A.set_y },
        0x4809, 0x6800, { bl: A.img_create }, 0x4604, 0x4908, { bl: A.img_set_src },
        0x4620, 0x2109, { bl: A.set_align }, 0x4620, 0xF06F, 0x0113, { bl: A.set_y }, 0xBD10,
        { lit: A.ram_bye_label }, { lit: A.ram_bye_screen }, { lit: byeDsc }]);
      hookCall(A.site_bye_font, A.style_text_font, hook, '关机页');
      notes.push('关机图 → ' + hex(byeDsc));
    }

    // 5) 开机提示词
    if (opt.bootText !== null && opt.bootText !== undefined) {
      const err = checkBootText(opt.bootText); need(!err, '开机提示词: ' + err);
      const s = [...opt.bootText].map(c => c.charCodeAt(0));
      expectBytes(A.boot_text, [...'MUB5 R2R DAC & AMPLIFIER'].map(c => c.charCodeAt(0)).concat([0, 0, 0, 0]), '开机提示词原文');
      need(u32(A.boot_text + A.boot_text_room) === A.font_text, '固件核对失败: 开机提示词后面的数据');
      if (s.length <= TEXT_INPLACE_MAX) {
        const b = new Uint8Array(A.boot_text_room); b.set(s); patch(A.boot_text, b, '开机提示词');
        notes.push('开机提示词 (原位置, ' + s.length + ' 字符)');
      } else {
        const sa = append(Uint8Array.from(s.concat([0])));
        const hook = code([0x4901, { bw: A.label_set_text }, 0x0000, { lit: sa }]);
        hookCall(A.site_boot_text, A.label_set_text, hook, '开机提示词');
        notes.push('开机提示词 (新位置 ' + hex(sa) + ', ' + s.length + ' 字符)');
      }
    }

    // 5a) 颜色: 把“算颜色”的两条指令换成直接给出颜色值 (K-ON 版同样的做法、同一批位置)
    const colors = opt.colors || {};
    for (const role of Object.keys(colors)) {
      need(Object.prototype.hasOwnProperty.call(COLOR_ROLES, role) && Array.isArray(DATA.colors[role]) && DATA.colors[role].length > 0, '颜色: 未知的分组 ' + role);
      need(typeof colors[role] === 'string' && /^#[0-9a-fA-F]{6}$/.test(colors[role]), '颜色: “' + colors[role] + '” 不是有效的颜色');
      const imm = color16(colors[role]);
      for (const [o, h] of DATA.colors[role]) { const orig = hexToBytes(h); need(orig.length === 6 || orig.length === 8, '内部错误: 颜色位置长度'); expectBytes(B + o, orig, '颜色位置'); patch(B + o, colorPatch(imm, orig.length), '颜色'); }
      notes.push('颜色·' + COLOR_NAMES[role] + ' → ' + colors[role].toLowerCase() + ' (' + DATA.colors[role].length + ' 处)');
    }

    // 5b) 试验: 升频模式 M1/M2 -> M1~M4 (2x/4x/8x/16x)
    if (opt.modes4) {
      need(Array.isArray(DATA.modes) && DATA.modes.length >= 3, '内部错误: 升频补丁数据缺失');
      for (const [o, oldH, newH] of DATA.modes) { expectBytes(B + o, hexToBytes(oldH), '升频模式代码'); patch(B + o, hexToBytes(newH), '升频模式'); }
      notes.push('升频模式 M1/M2 → M1~M4 (试验)');
    }

    // 6) 栈顶
    const sp = opt.sp === undefined ? SP_OFFICIAL : opt.sp;
    need(Number.isInteger(sp) && sp >= SP_OFFICIAL && sp <= SP_MAX && sp % 8 === 0, '栈顶地址必须在 ' + hex(SP_OFFICIAL) + ' ~ ' + hex(SP_MAX) + ' 之间, 且是 8 的倍数');
    need(u32(A.sp0) === SP_OFFICIAL && u32(A.sp1) === SP_OFFICIAL, '固件核对失败: 栈顶');
    if (sp !== SP_OFFICIAL) { patch(A.sp0, le32(sp), '栈顶'); patch(A.sp1, le32(sp), '栈顶'); notes.push('栈顶 → ' + hex(sp)); }

    // 7) 屏幕复位等待
    const ms = opt.lcdMs === undefined ? 120 : opt.lcdMs;
    need(LCD_CHOICES.includes(ms), '屏幕复位等待只能选 ' + LCD_CHOICES.join(' / ') + ' ms');
    expectBytes(A.lcd0, [0x78, 0x20], '屏幕复位等待'); expectBytes(A.lcd1, [0x78, 0x20], '屏幕复位等待');
    if (ms !== 120) { patch(A.lcd0, [ms], '屏幕复位等待'); patch(A.lcd1, [ms], '屏幕复位等待'); notes.push('屏幕复位等待 120 → ' + ms + ' ms'); }

    align4();
    const out = buf.slice(0, end);

    // ---- 成品自检 ----
    const odv = new DataView(out.buffer);
    need(B + out.length <= SIZE_CAP && SIZE_CAP <= FLASH_END, '自检失败: 固件超出 Flash');
    need(odv.getUint32(0, true) === sp && odv.getUint32(0x19C, true) === sp, '自检失败: 栈顶');
    need(odv.getUint32(4, true) === new DataView(base.buffer, base.byteOffset).getUint32(4, true), '自检失败: 复位入口被改动');
    // 原固件范围内, 除了登记过的补丁, 一个字节都不许变
    const allowed = new Uint8Array(base.length);
    for (const [o, n] of touched) allowed.fill(1, o, o + n);
    let changed = 0;
    for (let i = 0; i < base.length; i++) if (out[i] !== base[i]) { need(allowed[i], '自检失败: 意外改动 @' + hex(B + i)); changed++; }
    const inNew = (a, n) => a >= B + base.length && a + n <= B + out.length;
    function checkImg(dsc, w, h, cf, what) {
      need(inNew(dsc, 12), '自检失败: ' + what + '描述符位置'); const im = readImg(out, dsc);
      need(im.cf === cf && im.w === w && im.h === h && im.size === w * h * (cf === 5 ? 3 : 2) && inNew(im.data, im.size), '自检失败: ' + what);
    }
    const callTo = (addr) => { const b = decodeBranch(out, addr); return b && b.link ? b.target : 0; };
    if (wallDsc) { checkImg(wallDsc, SCR_W, SCR_H, 4, '壁纸'); need(inNew(callTo(A.site_home_bg), 24), '自检失败: 壁纸钩子'); }
    else need(callTo(A.site_home_bg) === A.style_bg_opa, '自检失败: 主界面背景');
    for (const s of A.tile_sites) need(frameDsc ? inNew(callTo(s), 44) : callTo(s) === A.style_border_opa, '自检失败: 菜单按钮');
    if (frameDsc) checkImg(frameDsc, TILE_W, TILE_H, 5, '边框图');
    if (opt.bootImg) checkImg(bootDsc, opt.bootImg.w, opt.bootImg.h, 5, '开机图');
    need(odv.getUint32(A.lit_boot_logo - B, true) === bootDsc, '自检失败: 开机图指针');
    if (byeDsc) { need(inNew(callTo(A.site_bye_font), 64), '自检失败: 关机钩子'); const im = readImg(out, byeDsc); need(im.cf === 5 && im.w <= LOGO_MAX_W && im.h <= LOGO_MAX_H, '自检失败: 关机图'); }
    else need(callTo(A.site_bye_font) === A.style_text_font, '自检失败: 关机页');
    { // 开机提示词: 顺着固件实际会走的路径把字符串读出来
      const t = callTo(A.site_boot_text); let sa = A.boot_text;
      if (t !== A.label_set_text) { need(inNew(t, 12), '自检失败: 提示词钩子'); sa = odv.getUint32(t + 8 - B, true); need(inNew(sa, 1), '自检失败: 提示词位置'); }
      let s = ''; for (let o = sa - B; out[o] !== 0; o++) { need(o < out.length - 1 && s.length <= TEXT_MAX, '自检失败: 提示词没有结尾'); s += String.fromCharCode(out[o]); }
      const want = (opt.bootText === null || opt.bootText === undefined) ? 'MUB5 R2R DAC & AMPLIFIER' : opt.bootText;
      need(s === want, '自检失败: 提示词内容');
    }
    { const f = new Font(out, A.font_menu_icon); for (const [cp, g] of f.map) { const q = f.gd(g), a = f.bitmap + q.idx, n = (q.w * q.h * f.bpp + 7) >> 3; need(a >= B && a + n <= B + out.length, '自检失败: 图标字形 U+' + cp.toString(16)); } }
    need(out[A.lcd0 - B] === ms && out[A.lcd1 - B] === ms && out[A.lcd0 - B + 1] === 0x20 && out[A.lcd1 - B + 1] === 0x20, '自检失败: 屏幕复位等待');
    for (const [o, oldH, newH] of DATA.modes) { const w = hexToBytes(opt.modes4 ? newH : oldH); for (let i = 0; i < w.length; i++) need(out[o + i] === w[i], '自检失败: 升频模式'); }
    for (const role of Object.keys(COLOR_ROLES)) for (const [o, h] of DATA.colors[role]) {
      const orig = hexToBytes(h), w = colors[role] ? colorPatch(color16(colors[role]), orig.length) : orig;
      for (let i = 0; i < w.length; i++) need(out[o + i] === w[i], '自检失败: 颜色 ' + role);
    }
    // HEX 往返
    const hexText = toHex(out, DATA.hexTail), back = parseHex(hexText);
    need(back.lo === B && back.data.length === out.length, '自检失败: HEX 长度');
    for (let i = 0; i < out.length; i++) need(back.data[i] === out[i], '自检失败: HEX 内容');

    return { bin: out, hex: hexText, notes, changedBytes: changed, addedBytes: out.length - base.length, size: out.length,
      dsc: { wall: wallDsc, frame: frameDsc, boot: bootDsc, bye: byeDsc } };
  }

  const api = { B, A, SCR_W, SCR_H, TILE_W, TILE_H, LOGO_MAX_W, LOGO_MAX_H, SP_OFFICIAL, SP_MAX, TEXT_MAX, TEXT_MAX_PX, TEXT_INPLACE_MAX, LCD_CHOICES, SIZE_CAP,
    init, build, checkBootText, sha256js, COLOR_ROLES, colorOf, color16, rgbOf16, Font, readImg, imgToRGBA, encodePixels, toHex, parseHex, branch, decodeBranch, hex,
    get base() { return BASE; }, get fontText() { return FONT_TEXT; } };
  root.MUB5 = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
