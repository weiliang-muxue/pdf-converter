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
            for x,y,color in [(0.9,0.04,(22,124,170)),(0.2,0.13,(255,204,85)),(0.8,0.13,(255,204,85))]:
                pixel=im.getpixel((int(w*x),int(h*y)))
                assert max(abs(a-b) for a,b in zip(pixel,color))<15,(name,x,y,pixel,color)
            checks.append(name+': rendered background colors and two-column grid')
        bitmap.close();page.close()
    doc.close()
verify('中文报告.pdf',['HTML 中文报告','FIRST','LEFT','RIGHT','SECOND PAGE'],2)
verify('second.pdf',['SECOND DOCUMENT'],1)
for name in ['html.zip.pdf','html-rar4.rar.pdf','html-rar5.rar.pdf','html.7z.pdf']:
    verify(name,['ARCHIVE STYLED','LEFT','RIGHT','LOCAL SCRIPT READY'],1)
verify('HTML长页.pdf',['SECOND DOCUMENT'],1,True)
verify('离线再次下载.pdf',['SECOND DOCUMENT'],1,True)
(root/'html-pdf-verification.json').write_text(json.dumps({'checks':checks,'passed':True},ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({'html_pdf_checks':len(checks),'passed':True}))
