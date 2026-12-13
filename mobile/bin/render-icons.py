# Renders the Budgetier "Rising b" icon into every Android and iPhone icon and splash PNG.
# Usage: python3 mobile/bin/render-icons.py <repo root>   (needs Pillow)
import sys, os
from PIL import Image, ImageDraw
NIGHT=(13,15,18,255); VOLT=(200,242,90,255); FLARE=(255,149,72,255)
SS=4
def glyph(d, s, ox, oy, volt=VOLT, flare=FLARE):
    """Draw Rising b in 100-unit logo coords scaled by s and offset (ox,oy)."""
    P=lambda x,y:(ox+x*s, oy+y*s)
    w=10*s; r=w/2
    def cap(x,y,c): cx,cy=P(x,y); d.ellipse([cx-r,cy-r,cx+r,cy+r],fill=c)
    def line(a,b,c):
        d.line([P(*a),P(*b)],fill=c,width=max(1,round(w))); cap(*a,c); cap(*b,c)
    line((36,22),(36,76),volt)
    line((36,44),(48,44),volt); line((36,76),(48,76),volt)
    # semicircle centre (48,60) radius 16, right half
    cx,cy=P(48,60); R=16*s
    d.arc([cx-R-r,cy-R-r,cx+R+r,cy+R+r],-90,90,fill=volt,width=max(1,round(w)))
    cx,cy=P(73,27); fr=6*s; d.ellipse([cx-fr,cy-fr,cx+fr,cy+fr],fill=flare)
def make(size, shape='full', bg=NIGHT, glyph_scale=1.0, volt=VOLT, flare=FLARE, w=None, h=None):
    W=(w or size)*SS; H=(h or size)*SS
    img=Image.new('RGBA',(W,H),(0,0,0,0)); d=ImageDraw.Draw(img)
    if shape=='full': d.rectangle([0,0,W,H],fill=bg)
    elif shape=='round': d.ellipse([0,0,W-1,H-1],fill=bg)
    elif shape=='tile': d.rounded_rectangle([0,0,W-1,H-1],radius=W*0.23,fill=bg)
    # glyph centred: glyph bbox x31..79 y17..81 -> centre (55,49)
    s=size*SS/100*glyph_scale
    glyph(d,s,W/2-55*s,H/2-49*s,volt,flare)
    return img.resize((W//SS,H//SS),Image.LANCZOS)
if __name__=='__main__':
    root=sys.argv[1]; res=root+'/mobile/android/app/src/main/res'
    for dpi,px in dict(mdpi=48,hdpi=72,xhdpi=96,xxhdpi=144,xxxhdpi=192).items():
        make(px,'tile',glyph_scale=0.9).save(f'{res}/mipmap-{dpi}/ic_launcher.png')
        make(px,'round',glyph_scale=0.8).save(f'{res}/mipmap-{dpi}/ic_launcher_round.png')
    import glob
    for f in glob.glob(res+'/drawable*/splash.png'):
        W,H=Image.open(f).size; m=min(W,H)
        img=make(m,'full',glyph_scale=0.32,w=W,h=H); img.save(f)
    ios=root+'/mobile/ios/App/App/Assets.xcassets'
    icon=make(1024,'full',glyph_scale=0.92).convert('RGB')
    icon.save(ios+'/AppIcon.appiconset/AppIcon-512@2x.png'); icon.save(ios+'/AppIcon.appiconset/AppIcon-Dark.png')
    make(1024,'full',bg=(0,0,0,255),glyph_scale=0.92,volt=(255,255,255,255),flare=(170,170,170,255)).convert('RGB').save(ios+'/AppIcon.appiconset/AppIcon-Tinted.png')
    sp=make(2732,'full',glyph_scale=0.18).convert('RGB')
    for n in ['splash-2732x2732.png','splash-2732x2732-1.png','splash-2732x2732-2.png','splash-dark-1x.png','splash-dark-2x.png','splash-dark-3x.png']:
        sp.save(ios+'/Splash.imageset/'+n)


