"""Ten made-up bands with known chords: a rhythm guitar and somebody else's solo over the same song, bass on the roots, drums on the beats."""
import sys,json,hashlib
from pathlib import Path
import numpy as np, soundfile as sf
from fretsight_worker.evaluation import guitarset
N=Path(sys.argv[1]); G=N/'guitarset'; SR=44100; T={t.name:t for t in guitarset.load(G)}
h=lambda s:hashlib.md5(('b'+s).encode()).hexdigest(); PC={'C':0,'D':2,'E':4,'F':5,'G':7,'A':9,'B':11}
def pc(l):
    r=l.split(':')[0].split('/')[0]; return None if r in('N','X') else (PC[r[0]]+r.count('#')-r.count('b'))%12
def load(t):
    x,sr=sf.read(t.audio,always_2d=True); assert sr==SR; return x.mean(1)
rms=lambda x:np.sqrt((x**2).mean())+1e-9
picks=[]
for genre in('BN','Funk','Jazz','Rock','SS'):
    c=sorted([n for n in T if n.endswith('_comp') and n[3:].startswith(genre)],key=h); seen=set()
    for n in c:
        song=n.split('_')[1]
        if song in seen: continue
        seen.add(song); picks.append(n)
        if len(seen)==2: break
rng=np.random.default_rng(1); out={}
for n in picks:
    song=n.split('_')[1]; solo=sorted([m for m in T if m.endswith('_solo') and m.split('_')[1]==song and m[:2]!=n[:2]],key=h)[0]
    a,b=T[n],T[solo]; x,y=load(a),load(b); L=min(len(x),len(y),30*SR); x,y=x[:L],y[:L]; beats=[t for t in a.beats if t<L/SR-.05]
    bass=np.zeros(L); drums=np.zeros(L); iv=a.chord_intervals
    def put(buf,t,s):
        i=int(t*SR); s=s[:max(0,L-i)]; buf[i:i+len(s)]+=s
    for k,t in enumerate(beats):
        nxt=beats[k+1] if k+1<len(beats) else t+.5; d=nxt-t
        lab=next((l for (s,e),l in zip(iv,a.chord_labels) if s<=t+.03<e),'N'); p=pc(lab)
        if p is not None:
            f=440*2**((28+(p-4)%12-69)/12); u=np.arange(int(d*.92*SR))/SR
            s=sum(np.sin(2*np.pi*f*j*u)/j**1.6 for j in range(1,7))*np.exp(-u*2.2)*np.minimum(1,u/.006); put(bass,t,s)
        u=np.arange(int(.18*SR))/SR
        if k%2==0: put(drums,t,1.6*np.sin(2*np.pi*(48*u+18*(1-np.exp(-u*30))/3))*np.exp(-u*18))
        else: put(drums,t,(.8*rng.standard_normal(len(u))+.5*np.sin(2*np.pi*190*u))*np.exp(-u*22))
        v=np.arange(int(.05*SR))/SR
        for q in(t,t+d/2): put(drums,q,.3*np.diff(rng.standard_normal(len(v)+1))*np.exp(-v*70))
    m=x/rms(x)+.8*y/rms(y)+1.0*bass/rms(bass)+.8*drums/rms(drums); m*=.9/np.abs(m).max(); sf.write(N/'band/wav'/f'{n}.wav',m,SR)
    out[n]={'solo':solo,'seconds':L/SR}; print(n,'+',solo,round(L/SR,1))
(N/'band/clips.json').write_text(json.dumps(out))
