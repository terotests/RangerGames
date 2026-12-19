import random, json
def ham(N, rng, iters):
    # zigzag start, then backbite moves
    p=[]
    for r in range(N):
        cs=range(N) if r%2==0 else range(N-1,-1,-1)
        for c in cs: p.append((r,c))
    for _ in range(iters):
        if rng.random()<0.5: p.reverse()
        h=p[0]; nb=[(h[0]+d[0],h[1]+d[1]) for d in ((1,0),(-1,0),(0,1),(0,-1))]
        nb=[q for q in nb if 0<=q[0]<N and 0<=q[1]<N and q!=p[1]]
        q=rng.choice(nb); i=p.index(q)
        p=p[:i][::-1]+p[i:]
    return p
def adj(a,b): return abs(a[0]-b[0])+abs(a[1]-b[1])==1
def make(N,k,rng):
    while True:
        p=ham(N,rng,N*N*60)
        L=N*N
        # random cut lengths >=3
        for _ in range(200):
            cuts=sorted(rng.sample(range(3,L-2),k-1))
            segs=[];prev=0
            for c in cuts+[L]: segs.append(p[prev:c]); prev=c
            if min(len(s) for s in segs)<3: continue
            if max(len(s) for s in segs)>L*0.45 and k>2: continue
            if any(adj(s[0],s[-1]) for s in segs): continue
            # avoid straight boring segments where endpoints in same row/col with straight path of len<N? keep
            return [[r*N+c for r,c in s] for s in segs]
plan=[(3,2)]*3+[(4,3),(4,3),(4,3),(4,4),(4,4),(4,4)]+[(5,4),(5,4),(5,5),(5,5),(5,5),(5,5)]+[(6,5),(6,5),(6,6),(6,6),(6,6),(6,6)]+[(7,6),(7,6),(7,7),(7,7),(7,7),(7,7)]
rng=random.Random(1224)
out=[]
for N,k in plan:
    out.append({"n":N,"p":make(N,k,rng)})
print(json.dumps(out,separators=(',',':')))
