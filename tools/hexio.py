import struct
def read(path):
    mem={}; base=0; tail=[]
    for line in open(path):
        line=line.strip()
        if not line: continue
        b=bytes.fromhex(line[1:]); n=b[0]; addr=(b[1]<<8)|b[2]; t=b[3]; dd=b[4:4+n]
        assert sum(b)&0xff==0
        if t==0:
            for i,x in enumerate(dd): mem[base+addr+i]=x
        elif t==4: base=((dd[0]<<8)|dd[1])<<16
        elif t in(5,3): tail.append(line)
    lo=min(mem); hi=max(mem); assert hi-lo+1==len(mem)
    return lo,bytes(mem[a] for a in range(lo,hi+1)),tail
def rec(addr,t,data):
    b=bytes([len(data),(addr>>8)&0xff,addr&0xff,t])+data
    return ':'+(b+bytes([(-sum(b))&0xff])).hex().upper()
def write(path,lo,data,tail):
    out=[]; cur=None
    for o in range(0,len(data),16):
        a=lo+o
        if (a>>16)!=cur: cur=a>>16; out.append(rec(0,4,struct.pack('>H',cur)))
        out.append(rec(a&0xffff,0,data[o:o+16]))
    out+=tail; out.append(':00000001FF')
    open(path,'w',newline='').write('\r\n'.join(out)+'\r\n' if write.crlf else '\n'.join(out)+'\n')
write.crlf=True
