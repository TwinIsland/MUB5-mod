#!/usr/bin/env python3
"""重新生成 ../data.js: 网页内嵌的官方 V2.6H1 固件 + K-ON 菜单图标包 + 4 档升频补丁。
平时不需要运行; 只有想更换图标包 / 升频补丁的来源固件时才用。所需文件都在本文件夹里:
  ../official/MUB5-V2.6H1.hex   官方固件
  src/kon-v4.hex                 K-ON v4 (图标来源)
  src/kon-v4-exp.hex             K-ON v4 试验版 (4 档升频来源)
  src/color_sites.json           可换色的位置表 (反汇编分析得到)
用法: python3 build_data.py"""
import sys,os,struct,base64,hashlib,json
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import hexio
from lvfont import Font,B
HERE=os.path.dirname(os.path.abspath(__file__)); ED=os.path.dirname(HERE)
lo,off,tail=hexio.read(os.path.join(ED,'official','MUB5-V2.6H1.hex')); assert lo==B
lo,v4,_=hexio.read(os.path.join(HERE,'src','kon-v4.hex')); assert lo==B
# 图标都是字体里的单色字形。把 K-ON v4 里和官方不一样的字形逐个取出来 (网页里按图标单独选用)
ICONFONTS=dict(menu=0x46f18,head=0x3f8f8,batt=0x40a00,home=0x4bc64,lock=0x53e50)
def glyph(f,g):
    q=f.gd(g); a=f.bitmap-B+q['idx']; n=(q['w']*q['h']*f.bpp+7)//8
    return q,bytes(f.d[a:a+n])
kon={}
for key,fa in ICONFONTS.items():
    f0=Font(off,fa); f4=Font(v4,fa); assert f0.bpp==f4.bpp and f0.cmap_num==f4.cmap_num==1 and f0.bitmap==f4.bitmap
    m0=dict(f0.codepoints()); kon[key]={}
    for cp,g in f4.codepoints():
        q,bmp=glyph(f4,g)
        if q['w']*q['h']==0: continue
        if cp in m0 and glyph(f0,m0[cp])==(q,bmp): continue
        kon[key]['%04X'%cp]=[q['adv'],q['w'],q['h'],q['ox'],q['oy'],base64.b64encode(bmp).decode()]
    print(key,'K-ON 字形',sorted(kon[key]))
f0=Font(off,ICONFONTS['menu']); f4=Font(v4,ICONFONTS['menu']); c0=f0.cm[0]; c4=f4.cm[0]
ul0=list(struct.unpack_from('<%dH'%c0['ll'],off,c0['ul']-B)); ul=list(struct.unpack_from('<%dH'%c4['ll'],v4,c4['ul']-B))
assert c0['type']==c4['type']==3 and ul[:len(ul0)]==ul0 and len(ul)==len(ul0)+2      # 新码点排在最后, 旧字形编号不变
strs=[]
for a in (0x317b0,0x317c0):
    assert off[a:a+4]!=v4[a:a+4] and off[a+3]==0 and v4[a+3]==0; strs.append([a,off[a:a+4].hex(),v4[a:a+4].hex()])
icons=dict(fonts=ICONFONTS,kon=kon,menuExt=dict(ul=ul,rangeLen=c4['len'],strs=strs))
# 文字字体: K-ON v4 换过的字形 (只取 ASCII / Latin-1, 符号类字形不动)
TEXTFONTS=dict(sym=0x3a52c,big=0x4bb48,small=0x4d894,text=0x51524,mid=0x53548)
konfont={}
for key,fa in TEXTFONTS.items():
    f0=Font(off,fa); f4=Font(v4,fa); assert f0.bpp==f4.bpp==4 and f0.line_height==f4.line_height and f0.base_line==f4.base_line
    m0=dict(f0.codepoints()); konfont[key]={}
    for cp,g in f4.codepoints():
        if cp>0xff or cp not in m0: continue
        q,bmp=glyph(f4,g)
        if glyph(f0,m0[cp])==(q,bmp): continue
        konfont[key]['%04X'%cp]=[q['adv'],q['w'],q['h'],q['ox'],q['oy'],base64.b64encode(bmp).decode()]
    print(key,'K-ON 字形数',len(konfont[key]),'kscale v4',struct.unpack_from('<H',v4,f4.dsco+16)[0],'kern v4',hex(f4.kern))
icons['konFont']=konfont
# 4 档升频 (试验版 = v4 + patch_modes.py); 这几段代码 K-ON 没动过, 和官方一致
lo,ex,_=hexio.read(os.path.join(HERE,'src','kon-v4-exp.hex')); assert lo==B
n=min(len(v4),len(ex)); assert len(v4)==len(ex)
modes=[]; i=0
while i<n:
    if v4[i]!=ex[i]:
        j=i; last=i
        while j<n and j-last<16:
            if v4[j]!=ex[j]: last=j
            j+=1
        a,b=i&~1,(last+2)&~1
        assert b<=len(off) and off[a:b]==v4[a:b],'升频补丁区域和官方不一致 %x'%a
        modes.append([a,off[a:b].hex(),ex[a:b].hex()]); i=b
    else: i+=1
print('modes',[(hex(a),len(o)//2) for a,o,_ in modes])
colors=json.load(open(os.path.join(HERE,'src','color_sites.json')))      # 颜色常量位置 (和 K-ON 版改的是同一批)
for r,l in colors.items():
    for e in l: a,h=e[0],e[1]; assert off[a:a+len(h)//2].hex()==h,(r,hex(a))
out=('// 由 tools/build_data.py 自动生成, 不要手改\n'
     'window.MUB5_DATA={\n baseName:"MUB5-V2.6H1",\n baseLen:%d,\n baseSha256:"%s",\n hexTail:%s,\n modes:%s,\n colors:%s,\n icons:%s,\n baseB64:"%s"\n};\n'
     %(len(off),hashlib.sha256(off).hexdigest(),json.dumps(tail),json.dumps(modes),json.dumps(colors),json.dumps(icons),base64.b64encode(off).decode()))
open(os.path.join(ED,'data.js'),'w').write(out)
print('base',len(off),hashlib.sha256(off).hexdigest(),'tail',tail)
