from PIL import Image, ImageDraw, ImageFilter
import math
S=4  # supersample
C=100 # output px per cell
def canvas(w,h): 
    im=Image.new("RGBA",(w*C*S,h*C*S),(0,0,0,0)); return im, ImageDraw.Draw(im)
def fin(im,name):
    w,h=im.size
    # soft shadow
    a=im.split()[3]
    sh=Image.new("RGBA",im.size,(0,0,0,0)); sh.putalpha(a.point(lambda v: v*0.35))
    sh=sh.filter(ImageFilter.GaussianBlur(10))
    base=Image.new("RGBA",im.size,(0,0,0,0)); base.alpha_composite(sh,(0,0)) if False else None
    out=Image.new("RGBA",im.size,(0,0,0,0)); 
    shifted=Image.new("RGBA",im.size,(0,0,0,0)); shifted.paste(sh,(10,14)); out.alpha_composite(shifted); out.alpha_composite(im)
    out=out.resize((w//S,h//S),Image.LANCZOS); out.save(name)
def P(v): return int(v*S)
def rr(d,box,r,fill,outline=None,width=0):
    d.rounded_rectangle([P(x) for x in box],P(r),fill=fill,outline=outline,width=P(width))
def ell(d,box,fill,outline=None,width=0):
    d.ellipse([P(x) for x in box],fill=fill,outline=outline,width=P(width))
def line(d,pts,fill,width):
    d.line([P(x) for x in pts],fill=fill,width=P(width),joint="curve")
    for i in range(0,len(pts),2): ell(d,(pts[i]-width/2,pts[i+1]-width/2,pts[i]+width/2,pts[i+1]+width/2),fill)
def poly(d,pts,fill,outline=None,width=0):
    d.polygon([P(x) for x in pts],fill=fill,outline=outline)

INK=(60,30,20,255)
def sleigh():
    im,d=canvas(2,1)
    G=(230,180,40,255)
    line(d,[18,92, 170,92, 184,90, 192,80, 188,70, 180,72],G,6)
    line(d,[50,92,50,78],G,5); line(d,[140,92,140,78],G,5)
    ell(d,(18,14,82,66),(150,100,60,255),INK,2)
    rr(d,(40,8,60,20),4,(120,80,45,255))
    rr(d,(66,26,92,50),3,(60,170,90,255),INK,2); d.rectangle([P(77),P(26),P(81),P(50)],fill=(255,215,60,255))
    ell(d,(104,12,140,48),(250,215,185,255),INK,2)
    ell(d,(100,28,144,62),(255,255,255,255),INK,2)
    poly(d,[100,18, 144,18, 134,0],(210,30,40,255))
    ell(d,(130,0,140,8),(255,255,255,255))
    rr(d,(98,14,146,24),5,(255,255,255,255))
    ell(d,(113,26,119,32),INK); ell(d,(125,26,131,32),INK)
    ell(d,(117,31,127,39),(235,120,110,255))
    rr(d,(10,48,172,84),14,(205,25,40,255),INK,2)
    poly(d,[150,48, 176,38, 190,44, 186,56, 170,62],(205,25,40,255))
    line(d,[150,48, 176,38, 190,44, 186,56],INK,2)
    line(d,[20,58, 160,58],(255,210,70,255),4)
    for x in (40,80,120): ell(d,(x-6,66,x+6,78),(255,210,70,255))
    fin(im,"img/reki.png")

def reindeer(name, body=(150,95,55,255)):
    im,d=canvas(2,1)
    dark=tuple(int(v*0.7) for v in body[:3])+(255,)
    for x in (40,56,120,136):
        line(d,[x,62,x,90],dark,8); ell(d,(x-5,87,x+5,95),INK)
    ell(d,(22,34,150,76),body,INK,2)
    ell(d,(40,54,130,74),(225,190,150,255))
    ell(d,(12,40,30,56),(255,255,255,255))
    poly(d,[130,48, 150,22, 164,28, 150,60],body)
    ell(d,(146,16,186,44),body,INK,2)
    ell(d,(176,24,196,40),(220,30,40,255),INK,2)
    ell(d,(164,22,170,28),INK)
    ell(d,(146,14,156,26),dark)
    A=(120,80,40,255)
    line(d,[156,16, 150,6, 140,4],A,4); line(d,[150,8, 152,3],A,3)
    line(d,[164,16, 170,6, 180,4],A,4); line(d,[170,8, 166,3],A,3)
    rr(d,(136,44,156,54),3,(40,150,80,255))
    fin(im,"img/"+name+".png")

def gifts(n,name,cols):
    im,d=canvas(n,1)
    for i in range(n):
        x=i*100; c,rb=cols[i%len(cols)]
        rr(d,(x+8,22,x+92,92),6,c,INK,2)
        rr(d,(x+4,16,x+96,36),5,tuple(min(255,int(v*1.1)) for v in c[:3])+(255,),INK,2)
        d.rectangle([P(x+44),P(16),P(x+56),P(92)],fill=rb)
        line(d,[x+50,16, x+34,4, x+28,12, x+50,16],rb,5)
        line(d,[x+50,16, x+66,4, x+72,12, x+50,16],rb,5)
        ell(d,(x+44,10,x+56,22),rb,INK,1)
        # dots
        for (a,b) in ((22,50),(76,70),(24,80),(74,44)):
            ell(d,(x+a-3,b-3,x+a+3,b+3),(255,255,255,150))
    fin(im,"img/"+name+".png")

import os; os.makedirs("img",exist_ok=True)
sleigh()
reindeer("poro")
reindeer("poro2",(120,80,50,255))
RED=(210,40,50,255); GRN=(40,150,80,255); BLU=(50,110,200,255); PUR=(140,70,180,255); GLD=(255,205,60,255); SIL=(235,235,245,255)
gifts(2,"lahja2a",[(GRN,GLD),(RED,SIL)])
gifts(2,"lahja2b",[(BLU,SIL),(PUR,GLD)])
gifts(3,"lahja3a",[(PUR,GLD),(GRN,SIL),(BLU,GLD)])
gifts(3,"lahja3b",[(RED,GLD),(GLD,(200,30,40,255)),(GRN,SIL)])
# vertical variants: rotate so top of picture faces left (reindeer looks up)
for f in os.listdir("img"):
    if f.endswith(".png") and not f.startswith("reki") and "_v" not in f:
        Image.open("img/"+f).rotate(90,expand=True).save("img/"+f[:-4]+"_v.png")
