import json, sys, warnings; warnings.filterwarnings("ignore")
from pathlib import Path
import numpy as np, mir_eval
import fretsight_worker.evaluation.guitarset as g
from fretsight_worker.evaluation.harte import to_harte
G=Path("/tmp/claude-0/s/507852819727/scratchpad/guitarset"); T={t.name:t for t in g.load(G)}
def hz(m): return 440*2**((np.asarray(m,float)-69)/12)
def nf(t, notes):
    if not notes: return 0,0,0
    r=mir_eval.transcription.precision_recall_f1_overlap(np.array([[n.start,max(n.end,n.start+.01)] for n in t.notes]),hz([n.midi for n in t.notes]),np.array([[a,max(b,a+.01)] for a,b,_ in notes]),hz([m for *_,m in notes]),offset_ratio=None)
    return r[0],r[1],r[2]
def cs(t, iv, lab):
    ri=np.array(t.chord_intervals); rl=[x if x!="N" else "N" for x in t.chord_labels]
    iv,lab=mir_eval.util.adjust_intervals(np.array(iv),lab,ri.min(),ri.max(),"N","N"); I,r,e=mir_eval.util.merge_labeled_intervals(ri,rl,iv,lab); d=mir_eval.util.intervals_to_durations(I)
    return [mir_eval.chord.weighted_accuracy(getattr(mir_eval.chord,k)(r,e),d) for k in ("root","majmin","sevenths")]
def spans(st, sy, end):
    o=sorted(zip(st,sy)); o=[x for i,x in enumerate(o) if i==len(o)-1 or o[i+1][0]>x[0]]
    return [[s,(o[i+1][0] if i+1<len(o) else end)] for i,(s,_) in enumerate(o) if (o[i+1][0] if i+1<len(o) else end)>s],[to_harte(y) for i,(s,y) in enumerate(o) if (o[i+1][0] if i+1<len(o) else end)>s]
rows={}
for p in sorted(Path("base").glob("*.json")):
    b=json.loads(p.read_text()); n=b["name"]; t=T[n]; R=rows[n]={}
    N=[(s/1000,e/1000,m) for s,e,m,c in b["notes"]]
    R["notes ours"]=nf(t,N)
    comp=not t.is_solo
    if comp: R["chords ours"]=cs(t,[[s/1000,e/1000] for s,e,_,_ in b["chords"]],[to_harte(c[2]) for c in b["chords"]])
    R["notes filtered"]=nf(t,[(s/1000,e/1000,m) for s,e,m,c in b["notes"] if c>=.4])
    for md in ("evidence","blind"):
        a=Path(f"ans/{md}-{n}.json")
        if not a.exists(): continue
        d=json.loads(a.read_text()); bad=set(d["falseNotes"]); R["notes "+md]=nf(t,[x for i,x in enumerate(N) if i not in bad]); R["both "+md]=nf(t,[x for i,x in enumerate(N) if i not in bad and b["notes"][i][3]>=.4])
        B=[x/1000 for x in b["beats"]]
        if comp and d["chords"]: R["chords "+md]=cs(t,*spans([0 if c["startBeat"]<=0 else B[min(c["startBeat"],len(B)-1)] for c in d["chords"]],[c["symbol"] for c in d["chords"]],b["dur"]/1000))
    a=Path(f"ans/ears-{n}.json")
    if comp and a.exists():
        d=json.loads(a.read_text()); 
        if d["chords"]: R["chords ears"]=cs(t,*spans([c["startSeconds"] for c in d["chords"]],[c["symbol"] for c in d["chords"]],b["dur"]/1000))
keys=["notes ours","notes filtered","notes evidence","notes blind","both evidence","chords ours","chords ears","chords evidence","chords blind"]
common=[n for n,R in rows.items() if "notes evidence" in R and "notes blind" in R]; print("clips with every condition:",len(common))
for k in keys:
    v=[rows[n][k] for n in common if k in rows[n]]
    if v: print(k.ljust(18),len(v),np.round(np.mean(v,0),3), "wins vs ours", sum(rows[n][k][-1 if "notes" in k or "both" in k else 0]>rows[n][k.split()[0].replace("both","notes")+" ours"][-1 if "notes" in k or "both" in k else 0] for n in common if k in rows[n]))
