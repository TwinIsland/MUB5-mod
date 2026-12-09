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
    highlight: '393434', icon1: 'ffffff', icon2: 'ffffff', icon3: 'ffffff', icon4: 'ffffff', bootText: 'ffffff',
    homeWhite: 'ffffff', headIcon: 'ffffff', tileName: 'ffffff', battNormal: 'ffffff', battFull: '7ffd80', battRed: 'ff2d2d' };
  const COLOR_NAMES = { homeText: '主界面文字', homeAccent: '主界面强调色', track: '音量条底色', panelBorder: '面板边框', tileBorder: '按钮边框', tileText: '按钮文字', highlight: '选中高亮', icon1: '图标(输入/输出)', icon2: '图标(声音)', icon3: '图标(电源/电池)', icon4: '图标(屏幕/系统)', bootText: '开机提示词',
    homeWhite: '主界面白字', headIcon: '菜单顶栏图标', tileName: '按钮名字', battNormal: '电池(平时)', battFull: '电池(充满)', battRed: '电池(充电中/没电)' };
  // '#rrggbb' -> 固件里的 16 位颜色值 (RGB565, 高低字节对调)
  function color16(hexStr) {
    const v = parseInt(hexStr.replace('#', ''), 16), r = ((v >> 16) * 31 + 127) / 255 | 0, g = (((v >> 8) & 255) * 63 + 127) / 255 | 0, b = ((v & 255) * 31 + 127) / 255 | 0;
    const c = (r << 11) | (g << 5) | b; return ((c & 0xff) << 8) | (c >> 8);
  }
  function rgbOf16(sw) { const c = ((sw & 0xff) << 8) | (sw >> 8); return [Math.round((c >> 11) * 255 / 31), Math.round(((c >> 5) & 63) * 255 / 63), Math.round((c & 31) * 255 / 31)]; }
  function movwR0(imm) { const h1 = 0xF240 | (((imm >> 11) & 1) << 10) | (imm >> 12), h2 = (((imm >> 8) & 7) << 12) | (imm & 0xff); return [h1 & 0xff, h1 >> 8, h2 & 0xff, h2 >> 8]; }
  // 颜色位置有三种: 普通 (把“取颜色 + 调用换算函数”整段换成 movw r0)、'lit' (改一个 24 位颜色常量, 固件自己再换算)、
  // 'jmp' (原地只有 4 字节, 跳到新增的一小段: movw r0 然后跳回换算函数之后)
  function colorLit(imm) { const c = ((imm & 0xff) << 8) | (imm >> 8); return [(c & 31) << 3, ((c >> 5) & 63) << 2, (c >> 11) << 3, 0]; }
  function hex24To16(v) { return (((v >> 16) & 0xf8) | ((v >> 13) & 7) | ((v & 0x1c00) << 3) | ((v & 0xf8) << 5)) & 0xffff; }   // 固件里的换算函数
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
    site_boot_logo_y: 0x0802CE6C,        // 开机页: mvn r1,#0x13 (logo 的 y = -20)
    lit_boot_logo: 0x0802CF08, logo_dsc: 0x0803EE48,
    site_bye_text: 0x08033910, bye_text: 0x08033954, bye_text_room: 8,   // 关机页: bl label_set_text / "Goodbye"
    site_bye_font: 0x08033936,         // 关机页: bl style_text_font
    ram_bye_screen: 0x200006A4, ram_bye_label: 0x200006A8,
    sp0: 0x08000000, sp1: 0x0800019C,
    lcd0: 0x0800446C, lcd1: 0x0800447C,
    color_hex_a: 0x0801798C, font_text: 0x08051524, font_big: 0x0804BB48, font_menu_icon: 0x08046F18,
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

  // ---- 可以更换的图标 (全是字体字形, 单色, 颜色由程序上色) ----
  const ICON_FONTS = {
    menu: { addr: 0x08046F18, bpp: 4, maxW: 32, maxH: 32 }, head: { addr: 0x0803F8F8, bpp: 4, maxW: 20, maxH: 20 },
    home: { addr: 0x0804BC64, bpp: 4, maxW: 28, maxH: 18 }, lock: { addr: 0x08053E50, bpp: 4, maxW: 20, maxH: 18 },
    batt: { addr: 0x08040A00, bpp: 8, maxW: 26, maxH: 22 },
  };
  // 文字字体 (5 套字号)。只换 0x20-0xFF 的字符, 字体里的符号类字形不动
  const TEXT_FONTS = { sym: { addr: 0x0803A52C, name: '小号 16（弹窗等）' }, big: { addr: 0x0804BB48, name: '大号 30（采样率、Goodbye）' }, small: { addr: 0x0804D894, name: '小号 16（按钮名字）' },
    text: { addr: 0x08051524, name: '正文 20（最常用）' }, mid: { addr: 0x08053548, name: '中号 18' } };
  const BYE_OFFICIAL = 'Goodbye', BOOT_OFFICIAL = 'MUB5 R2R DAC & AMPLIFIER', BYE_MAX = 24, BYE_INPLACE_MAX = 7;
  const MENU_EXT_SRC = { 0xE65E: 0xE61A, 0xE65D: 0xE616 };  // 新增码点在官方固件里原本共用的图标
  const ICON_SLOTS = [                                     // [id, 字体, 码点, 名字, 分组, 附加]
    ['m_input', 'menu', 0xE609, 'Input', '菜单按钮'], ['m_gain', 'menu', 0xE61D, 'Gain / FINE（共用）', '菜单按钮'], ['m_dcchg', 'menu', 0xE61E, 'DC-CHG', '菜单按钮'],
    ['m_output', 'menu', 0xE603, 'Output', '菜单按钮'], ['m_lock', 'menu', 0xE62A, 'Lock', '菜单按钮'], ['m_mode', 'menu', 0xE65C, 'Mode', '菜单按钮'],
    ['m_lcdbl', 'menu', 0xE60B, 'LCD-B/L', '菜单按钮'], ['m_lcdclose', 'menu', 0xE618, 'LCD Close', '菜单按钮'], ['m_autooff', 'menu', 0xE630, 'Auto off', '菜单按钮'],
    ['m_bypbat', 'menu', 0xE621, 'BYP-BAT', '菜单按钮'], ['m_about', 'menu', 0xE62B, 'About', '菜单按钮'], ['m_bt', 'menu', 0xE631, 'BT', '菜单按钮'],
    ['m_vol', 'menu', 0xE65E, 'VOL', '菜单按钮', { src: 0xE61A }], ['m_lineout', 'menu', 0xE65D, 'Line out', '菜单按钮', { src: 0xE616 }],
    ['m_hpapsv', 'menu', 0xE616, 'HPA-PSV', '菜单按钮'], ['m_display', 'menu', 0xE617, 'Display', '菜单按钮'], ['m_volknob', 'menu', 0xE61A, 'VOL-Knob', '菜单按钮'],
    ['h_left', 'head', 0xE61F, '上一页 ‹', '菜单顶栏'], ['h_home', 'head', 0xE60E, 'Home（回主界面）', '菜单顶栏', { maxW: 60 }], ['h_right', 'head', 0xE620, '下一页 ›', '菜单顶栏'],
    ['c_mid', 'home', 0xE636, '底部中间的图标', '主界面'], ['l_open', 'lock', 0xE63A, '右下角锁 · 未锁', '主界面'], ['l_shut', 'lock', 0xE639, '右下角锁 · 已锁', '主界面'],
    ['b_4', 'batt', 0xE621, '电量 4 格（满）', '电池'], ['b_3', 'batt', 0xE623, '电量 3 格', '电池'], ['b_2', 'batt', 0xE622, '电量 2 格', '电池'], ['b_1', 'batt', 0xE624, '电量 1 格', '电池'],
    ['b_0', 'batt', 0xE626, '电量空', '电池'], ['b_chg', 'batt', 0xE625, '充电中', '电池'], ['b_chg2', 'batt', 0xE627, '充电中（样式 2）', '电池'],
  ].map(([id, font, cp, name, group, x]) => Object.assign({ id, font, cp, name, group }, x || {}));
  const ICON_BY_ID = {}; for (const s of ICON_SLOTS) ICON_BY_ID[s.id] = s;
  const cpKey = (cp) => cp.toString(16).toUpperCase().padStart(4, '0');
  // 某个图标的官方 / K-ON 样子 (给网页画缩略图用): 返回 {w,h,a:Uint8Array 0..255} 或 null
  function iconLook(id, which) {
    const s = ICON_BY_ID[id], F = ICON_FONTS[s.font];
    if (which === 'kon') {
      const k = api.DATA.icons.kon[s.font][cpKey(s.cp)]; if (!k) return null;
      const n = k[1] * k[2], a = new Uint8Array(n), bmp = b64ToBytes(k[5]), max = (1 << F.bpp) - 1;
      for (let i = 0, bit = 0; i < n; i++, bit += F.bpp) a[i] = Math.floor(((bmp[bit >> 3] >> (8 - F.bpp - (bit & 7))) & max) * 255 / max);
      return { w: k[1], h: k[2], a };
    }
    const f = new Font(BASE, F.addr), r = f.alpha(f.map.get(s.src || s.cp)); return { w: r.q.w, h: r.q.h, a: r.a };
  }

  const BOOT_Y_OFF = [0x6F, 0xF0, 0x13, 0x01], BOOT_Y_MID = [0x4F, 0xF0, 0x00, 0x01];   // mvn r1,#0x13 (= -20)  /  mov.w r1,#0
  const bootLogoY = (bin) => (BOOT_Y_MID.every((v, i) => bin[A.site_boot_logo_y - B + i] === v) ? 0 : -20);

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
  let BASE = null, FONT_TEXT = null, FONT_BIG = null;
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
    BASE = d; FONT_TEXT = new Font(d, A.font_text); FONT_BIG = new Font(d, A.font_big);
    api.DATA = DATA;
    return { len: d.length, sha256: h };
  }

  // ---- 开机提示词检查 (返回错误文字, 没问题返回 null) ----
  function checkText(s, font, maxChars, maxPx) {
    if (typeof s !== 'string') return '必须是文字';
    for (const ch of s) { const c = ch.codePointAt(0); if (c < 0x20 || c > 0x7E) return '只能用英文字母、数字和常见符号 (不支持中文/emoji/换行)：“' + ch + '” 不行'; if (!font.has(c)) return '字体里没有字符 “' + ch + '”'; }
    if (s.length > maxChars) return '最多 ' + maxChars + ' 个字符 (现在 ' + s.length + ')';
    const w = font.textWidth(s);
    if (w > maxPx) return '太宽了：这行字有 ' + w + ' 像素，屏幕上最多放 ' + maxPx + ' 像素';
    return null;
  }
  const checkBootText = (s) => checkText(s, FONT_TEXT, TEXT_MAX, TEXT_MAX_PX);
  const checkByeText = (s) => checkText(s, FONT_BIG, BYE_MAX, TEXT_MAX_PX);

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

    // 3) 图标 (都是字体里的单色字形): 逐个换成 K-ON 版或用户自己的图。原来的位图一个字节不动,
    //    新位图 + 一份新的字形表追加到固件末尾, 再把字体里的字形表指针指过去。
    function applyGlyphs(addr, plan, isMenu) {              // 把 plan (码点 -> 字形) 写进某个字体: 位图和新字形表追加到末尾
        const f = new Font(buf, addr), cm = f.cm[0], gids = new Map(f.map);
        let n = 0; for (const g of f.map.values()) n = Math.max(n, g + 1);
        const rows = []; for (let g = 0; g < n; g++) rows.push(Array.from(buf.subarray(f.glyphDsc - B + g * 16, f.glyphDsc - B + g * 16 + 16)));
        let ext = null;
        if (isMenu) {                                      // 多加两个码点, 让 VOL / Line out 有自己的图标 (和 K-ON 版同一做法)
          ext = DATA.icons.menuExt; need(cm.type === 3 && cm.gid === 1 && ext.ul.length === cm.ll + 2, '固件核对失败: 图标码点表');
          for (let i = 0; i < cm.ll; i++) need(dv.getUint16(cm.ul - B + 2 * i, true) === ext.ul[i], '固件核对失败: 图标码点表内容');
          for (let i = cm.ll; i < ext.ul.length; i++) {
            const cp = cm.start + ext.ul[i], src = MENU_EXT_SRC[cp]; need(src && f.map.has(src) && ext.ul[i] > ext.ul[i - 1] && ext.ul[i] < ext.rangeLen, '内部错误: 新增图标码点');
            gids.set(cp, cm.gid + i); rows.push(rows[f.map.get(src)].slice()); need(rows.length === cm.gid + i + 1, '内部错误: 字形编号');
          }
        }
        for (const [cp, g] of plan) {
          const gid = gids.get(cp); need(gid !== undefined, '内部错误: 字体里没有这个码点');
          need(g.bmp.length === ((g.w * g.h * f.bpp + 7) >> 3), '内部错误: 字形位图长度');
          const idx = (g.bmp.length ? append(g.bmp) : B + end) - f.bitmap, r = new Uint8Array(16), rv = new DataView(r.buffer);
          rv.setUint32(0, idx, true); rv.setUint32(4, g.adv, true); rv.setUint16(8, g.w, true); rv.setUint16(10, g.h, true); rv.setInt16(12, g.ox, true); rv.setInt16(14, g.oy, true);
          rows[gid] = Array.from(r);
        }
        patch(B + f.dsco + 4, le32(append(Uint8Array.from(rows.flat()))), '字形表指针');
        if (ext) {
          const ub = new Uint8Array(ext.ul.length * 2); ext.ul.forEach((u, i) => { ub[i * 2] = u & 0xff; ub[i * 2 + 1] = u >> 8; });
          const ulAddr = append(ub);
          patch(B + cm.off + 4, [ext.rangeLen & 0xff, ext.rangeLen >> 8], '图标码点范围');
          patch(B + cm.off + 8, le32(ulAddr), '图标码点表指针');
          patch(B + cm.off + 16, [ext.ul.length & 0xff, ext.ul.length >> 8], '图标码点数量');
          for (const [o, oldH, newH] of ext.strs) { expectBytes(B + o, hexToBytes(oldH), '菜单图标字符'); patch(B + o, hexToBytes(newH), '菜单图标字符'); }
        }
    }
    const iconPlan = {};                                   // 字体 key -> Map(码点 -> {adv,w,h,ox,oy,bmp})
    {
      const sel = opt.icons || {}; let nKon = 0, nOwn = 0;
      need(typeof sel === 'object', '图标选项无效');
      for (const id of Object.keys(sel)) {
        const s = ICON_BY_ID[id], v = sel[id]; need(s, '未知的图标: ' + id);
        if (v === null || v === undefined || v === 'official') continue;
        const F = ICON_FONTS[s.font], f = new Font(buf, F.addr); let g;
        need(f.cmapNum === 1 && f.bpp === F.bpp && f.fmt === 0, '固件核对失败: 图标字体结构');
        if (v === 'kon') {
          const k = DATA.icons.kon[s.font][cpKey(s.cp)]; need(k, s.name + '：没有 K-ON 版图标');
          g = { adv: k[0], w: k[1], h: k[2], ox: k[3], oy: k[4], bmp: b64ToBytes(k[5]) }; nKon++;
        } else {
          const mw = s.maxW || F.maxW, mh = F.maxH, what = '图标“' + s.name + '”';
          need(v && v.alpha instanceof Uint8Array && Number.isInteger(v.w) && Number.isInteger(v.h), what + '数据无效');
          need(v.w >= 1 && v.h >= 1 && v.w <= mw && v.h <= mh, what + '尺寸超出 ' + mw + '×' + mh);
          need(v.alpha.length === v.w * v.h, what + '数据长度不对');
          const q0 = f.gd(f.map.get(s.src || s.cp)), max = (1 << F.bpp) - 1, advPx = q0.adv >> 4;
          const bmp = new Uint8Array((v.w * v.h * F.bpp + 7) >> 3); let ink = 0;
          for (let i = 0, bit = 0; i < v.alpha.length; i++, bit += F.bpp) {
            const lv = Math.round(v.alpha[i] * max / 255); if (lv) ink++;
            bmp[bit >> 3] |= lv << (8 - F.bpp - (bit & 7));
          }
          need(ink > 0, what + '是全透明的, 什么都看不见');
          let adv = q0.adv, ox;
          if (v.w > advPx) { adv = (v.w + 2) * 16; ox = 1; }
          else ox = Math.min(Math.max(Math.round(q0.ox + q0.w / 2 - v.w / 2), 0), advPx - v.w);
          need(v.h <= f.lineHeight, what + '太高');
          const oy = Math.min(Math.max(Math.round(q0.oy + q0.h / 2 - v.h / 2), -f.baseLine), f.lineHeight - f.baseLine - v.h);
          g = { adv, w: v.w, h: v.h, ox, oy, bmp }; nOwn++;
        }
        need(g.bmp.length === ((g.w * g.h * F.bpp + 7) >> 3), '内部错误: 图标位图长度');
        (iconPlan[s.font] = iconPlan[s.font] || new Map()).set(s.cp, g);
      }
      for (const key of Object.keys(iconPlan)) applyGlyphs(ICON_FONTS[key].addr, iconPlan[key], key === 'menu');
      if (nKon) notes.push('图标 · K-ON 版 ' + nKon + ' 个');
      if (nOwn) notes.push('图标 · 自定义 ' + nOwn + ' 个');
    }

    // 3b) 文字字体: 整套换成 K-ON 版或用户字体。行高/基线保持官方值 (排版不变), 字距表停用 (那是给原字体量身定的)
    const fontPlan = {};
    if (opt.font !== null && opt.font !== undefined && opt.font !== 'official') {
      for (const key of Object.keys(TEXT_FONTS)) {
        const T = TEXT_FONTS[key], f = new Font(buf, T.addr), plan = new Map();
        need(f.bpp === 4 && f.fmt === 0, '固件核对失败: 文字字体结构');
        if (opt.font === 'kon') {
          const K = DATA.icons.konFont[key];
          for (const k of Object.keys(K)) { const v = K[k]; plan.set(parseInt(k, 16), { adv: v[0], w: v[1], h: v[2], ox: v[3], oy: v[4], bmp: b64ToBytes(v[5]) }); }
        } else {
          const G = opt.font[key]; need(G && typeof G === 'object', '字体数据不完整: ' + key);
          for (const [cp] of f.map) {
            if (cp > 0xFF) continue;
            const v = G[cp]; if (!v) { need(cp > 0x7E, '字体里缺少字符 “' + String.fromCharCode(cp) + '”'); continue; }
            const what = '字体字符 “' + String.fromCharCode(cp) + '”';
            need([v.adv, v.w, v.h, v.ox, v.oy].every(Number.isInteger) && v.alpha instanceof Uint8Array && v.alpha.length === v.w * v.h, what + '数据无效');
            need(v.w >= 0 && v.h >= 0 && v.w <= 64 && v.h <= f.lineHeight && v.adv >= 0 && v.adv <= 64 * 16 && v.ox >= -8 && v.ox + v.w <= 72, what + '尺寸超出范围');
            need(v.w * v.h === 0 || (v.oy >= -f.baseLine && v.oy + v.h <= f.lineHeight - f.baseLine), what + '超出了行高');
            const bmp = new Uint8Array((v.w * v.h * 4 + 7) >> 3);
            for (let i = 0; i < v.alpha.length; i++) bmp[i >> 1] |= Math.round(v.alpha[i] * 15 / 255) << (i & 1 ? 0 : 4);
            plan.set(cp, { adv: v.adv, w: v.w, h: v.h, ox: v.ox, oy: v.oy, bmp });
          }
          let ink = 0; for (const g of plan.values()) for (const b of g.bmp) if (b) { ink++; break; }
          need(ink >= 60, '这个字体画出来几乎是空的, 不能用');
        }
        applyGlyphs(T.addr, plan, false); fontPlan[key] = plan;
        const f2 = new Font(buf, T.addr); if (dv.getUint16(f2.dsco + 16, true) !== 0) patch(B + f2.dsco + 16, [0, 0], '停用字距表');
      }
      notes.push(opt.font === 'kon' ? '文字字体 → K-ON 版 (5 套字号)' : '文字字体 → 自定义 (5 套字号)');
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
    // 开机图上下居中: 官方把图放在中心偏上 20 像素 (给下面的文字留位置), 这里把 -20 改成 0
    expectBytes(A.site_boot_logo_y, BOOT_Y_OFF, '开机图位置');
    if (opt.bootCenter) { patch(A.site_boot_logo_y, BOOT_Y_MID, '开机图位置'); notes.push('开机图上下居中'); }
    if (opt.bootText !== null && opt.bootText !== undefined) {
      const err = checkBootText(opt.bootText); need(!err, '开机提示词: ' + err);
      need(new Font(buf, A.font_text).textWidth(opt.bootText) <= TEXT_MAX_PX, '开机提示词: 换了字体以后太宽了, 请改短一点');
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
    else need(new Font(buf, A.font_text).textWidth(BOOT_OFFICIAL) <= SCR_W, '换了字体以后官方开机提示词放不下');

    // 5b) 关机文字 (官方是 "Goodbye")
    if (opt.byeText !== null && opt.byeText !== undefined) {
      const err = checkByeText(opt.byeText); need(!err, '关机文字: ' + err);
      need(new Font(buf, A.font_big).textWidth(opt.byeText) <= TEXT_MAX_PX, '关机文字: 换了字体以后太宽了, 请改短一点');
      const t = [...opt.byeText].map(c => c.charCodeAt(0));
      expectBytes(A.bye_text, [...BYE_OFFICIAL].map(c => c.charCodeAt(0)).concat([0]), '关机文字原文');
      need(u32(A.bye_text + A.bye_text_room) === A.font_big, '固件核对失败: 关机文字后面的数据');
      if (t.length <= BYE_INPLACE_MAX) {
        const b = new Uint8Array(A.bye_text_room); b.set(t); patch(A.bye_text, b, '关机文字');
        notes.push('关机文字 (原位置, ' + t.length + ' 字符)');
      } else {
        const sa = append(Uint8Array.from(t.concat([0])));
        const hook = code([0x4901, { bw: A.label_set_text }, 0x0000, { lit: sa }]);
        hookCall(A.site_bye_text, A.label_set_text, hook, '关机文字');
        notes.push('关机文字 (新位置 ' + hex(sa) + ', ' + t.length + ' 字符)');
      }
    }

    // 5a) 颜色: 把“算颜色”的两条指令换成直接给出颜色值 (K-ON 版同样的做法、同一批位置)
    const colors = opt.colors || {}; const colorHooks = {};
    for (const role of Object.keys(colors)) {
      need(Object.prototype.hasOwnProperty.call(COLOR_ROLES, role) && Array.isArray(DATA.colors[role]) && DATA.colors[role].length > 0, '颜色: 未知的分组 ' + role);
      need(typeof colors[role] === 'string' && /^#[0-9a-fA-F]{6}$/.test(colors[role]), '颜色: “' + colors[role] + '” 不是有效的颜色');
      const imm = color16(colors[role]);
      for (const [o, h, kind, resume] of DATA.colors[role]) {
        const orig = hexToBytes(h); expectBytes(B + o, orig, '颜色位置');
        if (kind === 'lit') { need(orig.length === 4 && orig[3] === 0 && (o & 3) === 0, '内部错误: 颜色常量'); const l = colorLit(imm); need(hex24To16(l[0] | (l[1] << 8) | (l[2] << 16)) === imm, '内部错误: 颜色换算'); patch(B + o, l, '颜色常量'); }
        else if (kind === 'jmp') {
          need(orig.length === 4 && (orig[3] & 0xf8) === 0xe0, '内部错误: 颜色跳转位置');                 // 原来是: mov r0,rX ; b <换算函数调用>
          const rel = ((orig[2] | ((orig[3] & 7) << 8)) ^ 0x400) - 0x400, callAt = B + o + 2 + 4 + rel * 2;
          need(callAt + 4 === resume, '固件核对失败: 颜色跳转目标'); expectCall(callAt, A.color_hex_a, '颜色换算调用');
          const m = movwR0(imm), hook = code([m[0] | (m[1] << 8), m[2] | (m[3] << 8), { bw: resume }]);
          patch(B + o, branch(B + o, hook, false), '颜色跳转'); colorHooks[o] = hook;
        } else { need(!kind && (orig.length === 6 || orig.length === 8), '内部错误: 颜色位置长度'); patch(B + o, colorPatch(imm, orig.length), '颜色'); }
      }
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
    { const w = opt.bootCenter ? BOOT_Y_MID : BOOT_Y_OFF; for (let i = 0; i < 4; i++) need(out[A.site_boot_logo_y - B + i] === w[i], '自检失败: 开机图位置'); }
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
    { // 关机文字: 同样顺着实际路径读
      const t = callTo(A.site_bye_text); let sa = A.bye_text;
      if (t !== A.label_set_text) { need(inNew(t, 12), '自检失败: 关机文字钩子'); need(out[t - B] === 0x01 && out[t - B + 1] === 0x49 && decodeBranch(out, t + 2).target === A.label_set_text, '自检失败: 关机文字钩子内容'); sa = odv.getUint32(t + 8 - B, true); need(inNew(sa, 1), '自检失败: 关机文字位置'); }
      let s = ''; for (let o = sa - B; out[o] !== 0; o++) { need(o < out.length - 1 && s.length <= BYE_MAX, '自检失败: 关机文字没有结尾'); s += String.fromCharCode(out[o]); }
      need(s === ((opt.byeText === null || opt.byeText === undefined) ? BYE_OFFICIAL : opt.byeText), '自检失败: 关机文字内容');
    }
    for (const key of Object.keys(TEXT_FONTS)) {           // 文字字体: 每个字形和预期逐字节比
      const fo = new Font(out, TEXT_FONTS[key].addr), fb = new Font(base, TEXT_FONTS[key].addr), plan = fontPlan[key];
      need(fo.bitmap === fb.bitmap && fo.map.size === fb.map.size && fo.lineHeight === fb.lineHeight && fo.baseLine === fb.baseLine, '自检失败: 文字字体 ' + key);
      need(plan ? inNew(fo.glyphDsc, 16) && odv.getUint16(fo.dsco + 16, true) === 0 : fo.glyphDsc === fb.glyphDsc && odv.getUint16(fo.dsco + 16, true) === new DataView(base.buffer, base.byteOffset).getUint16(fb.dsco + 16, true), '自检失败: 文字字形表 ' + key);
      for (const [cp, g] of fo.map) {
        const q = fo.gd(g), a = fo.bitmap + q.idx, n = (q.w * q.h * 4 + 7) >> 3, what = '自检失败: 字符 U+' + cp.toString(16), p = plan && plan.get(cp);
        need(a >= B && a + n <= B + out.length && fb.map.get(cp) === g, what);
        if (p) { need(q.adv === p.adv && q.w === p.w && q.h === p.h && q.ox === p.ox && q.oy === p.oy && n === p.bmp.length && (n === 0 || inNew(a, n)), what); for (let i = 0; i < n; i++) need(out[a - B + i] === p.bmp[i], what); }
        else { const q0 = fb.gd(g); need(q.idx === q0.idx && q.adv === q0.adv && q.w === q0.w && q.h === q0.h && q.ox === q0.ox && q.oy === q0.oy, what); }
      }
    }
    for (const key of Object.keys(ICON_FONTS)) {           // 图标: 顺着成品固件的字体把每个字形读出来, 和预期逐字节比
      const F = ICON_FONTS[key], fo = new Font(out, F.addr), fb = new Font(base, F.addr), plan = iconPlan[key], ext = key === 'menu' && plan;
      need(fo.bpp === F.bpp && fo.bitmap === fb.bitmap && fo.map.size === fb.map.size + (ext ? 2 : 0), '自检失败: 图标字体 ' + key);
      need(plan ? inNew(fo.glyphDsc, 16) : fo.glyphDsc === fb.glyphDsc, '自检失败: 图标字形表 ' + key);
      for (const [cp, g] of fo.map) {
        const q = fo.gd(g), a = fo.bitmap + q.idx, n = (q.w * q.h * fo.bpp + 7) >> 3, what = '自检失败: 图标 U+' + cp.toString(16);
        need(a >= B && a + n <= B + out.length, what);
        const p = plan && plan.get(cp);
        if (p) { need(inNew(a, n) && q.adv === p.adv && q.w === p.w && q.h === p.h && q.ox === p.ox && q.oy === p.oy && n === p.bmp.length, what); for (let i = 0; i < n; i++) need(out[a - B + i] === p.bmp[i], what); }
        else { const src = fb.map.has(cp) ? cp : MENU_EXT_SRC[cp]; need(ext || fb.map.has(cp), what); const q0 = fb.gd(fb.map.get(src));
          need(q.idx === q0.idx && q.adv === q0.adv && q.w === q0.w && q.h === q0.h && q.ox === q0.ox && q.oy === q0.oy, what); }
      }
      if (key === 'menu') for (const [o, oldH, newH] of DATA.icons.menuExt.strs) { const w = hexToBytes(ext ? newH : oldH); for (let i = 0; i < w.length; i++) need(out[o + i] === w[i], '自检失败: 菜单图标字符'); }
    }
    need(out[A.lcd0 - B] === ms && out[A.lcd1 - B] === ms && out[A.lcd0 - B + 1] === 0x20 && out[A.lcd1 - B + 1] === 0x20, '自检失败: 屏幕复位等待');
    for (const [o, oldH, newH] of DATA.modes) { const w = hexToBytes(opt.modes4 ? newH : oldH); for (let i = 0; i < w.length; i++) need(out[o + i] === w[i], '自检失败: 升频模式'); }
    for (const role of Object.keys(COLOR_ROLES)) for (const [o, h, kind, resume] of DATA.colors[role]) {
      const orig = hexToBytes(h), imm = colors[role] ? color16(colors[role]) : -1; let w = orig;
      if (imm >= 0 && kind === 'lit') { w = colorLit(imm); need(hex24To16(w[0] | (w[1] << 8) | (w[2] << 16)) === imm, '自检失败: 颜色常量 ' + role); }
      else if (imm >= 0 && kind === 'jmp') {                 // 顺着跳转读: 必须落在新增区, 内容是 movw r0,#颜色 ; b.w 回原处
        const b = decodeBranch(out, B + o); need(b && !b.link && inNew(b.target, 8) && b.target === colorHooks[o], '自检失败: 颜色跳转 ' + role);
        const m = movwR0(imm); for (let i = 0; i < 4; i++) need(out[b.target - B + i] === m[i], '自检失败: 颜色跳转内容 ' + role);
        const back = decodeBranch(out, b.target + 4); need(back && !back.link && back.target === resume, '自检失败: 颜色跳回 ' + role); continue;
      } else if (imm >= 0) w = colorPatch(imm, orig.length);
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
    init, build, bootLogoY, checkBootText, checkByeText, TEXT_FONTS, BYE_OFFICIAL, BYE_MAX, ICON_FONTS, ICON_SLOTS, iconLook, sha256js, COLOR_ROLES, colorOf, color16, rgbOf16, Font, readImg, imgToRGBA, encodePixels, toHex, parseHex, branch, decodeBranch, hex,
    get base() { return BASE; }, get fontText() { return FONT_TEXT; }, get fontBig() { return FONT_BIG; } };
  root.MUB5 = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
