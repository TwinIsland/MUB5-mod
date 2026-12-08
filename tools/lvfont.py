import struct
B=0x08000000
class Font:
    def __init__(s,d,fo):
        s.d=d; s.fo=fo
        s.fn_dsc,s.fn_bmp,s.line_height,s.base_line,s.subpx,s.ul_pos,s.ul_th,s.dsc=struct.unpack_from('<IIhhBbbxI',d,fo)
        o=s.dsc-B; s.dsco=o
        s.bitmap,s.glyph_dsc,s.cmaps,s.kern,s.kscale,bits=struct.unpack_from('<IIIIHH',d,o)
        s.cmap_num=bits&0x1ff; s.bpp=(bits>>9)&0xf; s.kern_classes=(bits>>13)&1; s.fmt=(bits>>14)&3
        s.cm=[]
        for i in range(s.cmap_num):
            c=s.cmaps-B+i*20
            rs,rl,gs,ul,ol,ll,t=struct.unpack_from('<IHHIIHB',d,c)
            s.cm.append(dict(off=c,start=rs,len=rl,gid=gs,ul=ul,ol=ol,ll=ll,type=t))
        s.nglyph=0
        for c in s.cm:
            if c['type']==2: s.nglyph=max(s.nglyph,c['gid']+c['len'])
            elif c['type'] in (1,3): s.nglyph=max(s.nglyph,c['gid']+c['ll'])
            else: s.nglyph=max(s.nglyph,c['gid']+c['len'])
    def gd(s,g):
        o=s.glyph_dsc-B+g*16
        idx,adv,bw,bh,ox,oy=struct.unpack_from('<IIHHhh',s.d,o)
        return dict(idx=idx,adv=adv,w=bw,h=bh,ox=ox,oy=oy)
    def codepoints(s):
        r=[]
        for c in s.cm:
            if c['type']==2:
                r+=[(c['start']+i,c['gid']+i) for i in range(c['len'])]
            elif c['type'] in(1,3):
                for i in range(c['ll']):
                    u=struct.unpack_from('<H',s.d,c['ul']-B+2*i)[0]
                    g=c['gid']+i if c['type']==3 else c['gid']+struct.unpack_from('<H',s.d,c['ol']-B+2*i)[0]
                    r.append((c['start']+u,g))
            else:
                for i in range(c['len']):
                    r.append((c['start']+i,c['gid']+s.d[c['ol']-B+i]))
        return r
    def pixels(s,g):
        q=s.gd(g); o=s.bitmap-B+q['idx']; px=[]
        n=q['w']*q['h']; bpp=s.bpp
        bit=0
        for i in range(n):
            byte=s.d[o+bit//8]; v=(byte>>(8-bpp-(bit%8)))&((1<<bpp)-1); px.append(v*255//((1<<bpp)-1)); bit+=bpp
        return q,px
