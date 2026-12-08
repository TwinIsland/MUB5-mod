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
ICONFONT=0x46f18
f0=Font(off,ICONFONT); f4=Font(v4,ICONFONT)
assert f0.bitmap==f4.bitmap and f0.bpp==f4.bpp==4 and f0.cmap_num==f4.cmap_num==1
r0,r1=f0.bitmap-B,f0.glyph_dsc-B+16*f0.nglyph          # 原地替换: 位图区 + 旧字形表
assert r1==f0.cm[0]['ul']-B
OLD_END=0x77884                                         # v4 里这之后是新增图标数据
tab=[]; extra=[]
for g in range(f4.nglyph):
    q=f4.gd(g); a=f4.bitmap-B+q['idx']; n=(q['w']*q['h']*4+7)//8
    if a>=len(off):
        assert a>=OLD_END; extra.append(dict(g=g,bmp=base64.b64encode(v4[a:a+n]).decode()))
    else: assert r0<=a and a+n<=f0.glyph_dsc-B,hex(a)
    tab.append([q['idx'],q['adv'],q['w'],q['h'],q['ox'],q['oy']])
c4=f4.cm[0]; ul=list(struct.unpack_from('<%dH'%c4['ll'],v4,c4['ul']-B))
strs=[]
for a in (0x317b0,0x317c0):
    assert off[a:a+4]!=v4[a:a+4]; strs.append([a,off[a:a+4].hex(),v4[a:a+4].hex()])
icons=dict(font=ICONFONT,r0=r0,region=base64.b64encode(v4[r0:r1]).decode(),tab=tab,extra=extra,ul=ul,
           rangeLen=c4['len'],strs=strs)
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
    for a,h in l: assert off[a:a+len(h)//2].hex()==h,(r,hex(a))
out=('// 由 tools/build_data.py 自动生成, 不要手改\n'
     'window.MUB5_DATA={\n baseName:"MUB5-V2.6H1",\n baseLen:%d,\n baseSha256:"%s",\n hexTail:%s,\n modes:%s,\n colors:%s,\n icons:%s,\n baseB64:"%s"\n};\n'
     %(len(off),hashlib.sha256(off).hexdigest(),json.dumps(tail),json.dumps(modes),json.dumps(colors),json.dumps(icons),base64.b64encode(off).decode()))
open(os.path.join(ED,'data.js'),'w').write(out)
print('base',len(off),hashlib.sha256(off).hexdigest(),'icons region %x..%x'%(r0,r1),'extra',[e['g'] for e in extra],'nglyph',f0.nglyph,f4.nglyph,'tail',tail)
