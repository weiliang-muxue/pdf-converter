"""Independent PDF content, paper size and rendered style checks."""
import json,sys,unicodedata
from pathlib import Path
from pypdf import PdfReader
import pypdfium2 as pdfium

root=Path(sys.argv[1]);checks=[]
def verify(name,expected,pages=None,long=False):
    path=root/name;r=PdfReader(path)
    if pages is not None: assert len(r.pages)==pages,(name,len(r.pages))
    text='\n'.join(page.extract_text() for page in r.pages)
    # Chromium's Linux CJK font maps some shared glyphs to Kangxi radicals;
    # PDF extractors also infer different spaces between positioned glyphs.
    # Normalize Unicode compatibility forms and layout whitespace only. The
    # required letters, Chinese characters, order, page count and visual checks
    # remain mandatory, so missing/wrong content still fails verification.
    canonical=lambda value: ''.join(unicodedata.normalize('NFKC',value).split())
    for word in expected: assert canonical(word) in canonical(text),(name,word,text)
    if not long:
        for page in r.pages:
            assert abs(float(page.mediabox.width)-595.28)<1 and abs(float(page.mediabox.height)-841.89)<1
    else: assert abs(float(r.pages[0].mediabox.width)-960)<1
    checks.append(name+': paper dimensions and selectable text')
    doc=pdfium.PdfDocument(path)
    for i in range(len(doc)):
        page=doc[i];bitmap=page.render(scale=1.5);im=bitmap.to_pil().convert('RGB');im.save(root/(path.stem+'-page'+str(i+1)+'.png'))
        if i==0 and name not in ['second.pdf','HTML长页.pdf','离线再次下载.pdf']:
            # The desktop grid remains two columns after scaling to A4.
            w,h=im.size
            def matches(x,y,color):
                pixel=im.getpixel((int(w*x),y))
                return max(abs(a-b) for a,b in zip(pixel,color))<15
            # A4 reading layout gives the heading more physical height than the
            # 1280px desktop layout. Locate the actual header, then require a
            # continuous band containing both grid columns and the gap between.
            header=[y for y in range(h//2) if matches(.9,y,(22,124,170))]
            assert len(header)>=12,(name,'header background missing')
            run=0
            for y in range(header[-1]+1,h//2):
                yellow=(255,204,85)
                run=run+1 if matches(.2,y,yellow) and matches(.8,y,yellow) and not matches(.5,y,yellow) else 0
                if run>=12: break
            assert run>=12,(name,'missing two-column grid below header')
            checks.append(name+': rendered background colors and two-column grid')
        bitmap.close();page.close()
    doc.close()
verify('中文报告.pdf',['HTML 中文报告','FIRST','LEFT','RIGHT','SECOND PAGE'],2)
verify('second.pdf',['SECOND DOCUMENT'],1)
for name in ['html.zip.pdf','html-rar4.rar.pdf','html-rar5.rar.pdf','html.7z.pdf']:
    verify(name,['ARCHIVE STYLED','LEFT','RIGHT','LOCAL SCRIPT READY'],1)
verify('HTML长页.pdf',['SECOND DOCUMENT'],1,True)
verify('离线再次下载.pdf',['SECOND DOCUMENT'],1)
(root/'html-pdf-verification.json').write_text(json.dumps({'checks':checks,'passed':True},ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({'html_pdf_checks':len(checks),'passed':True}))
