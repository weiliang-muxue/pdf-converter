import json, sys, unicodedata
from pathlib import Path
from pypdf import PdfReader

root=Path(sys.argv[1]); checks=[]
canonical=lambda s: ''.join(unicodedata.normalize('NFKC',s).split())
for name in ['A4-readable','A4-original','A4-landscape','Long']:
    reader=PdfReader(root/(name+'.pdf'))
    pages=[canonical(p.extract_text()) for p in reader.pages]
    text=''.join(pages)
    for banned in ['NAVHANDLE','查看pdf版本','打印版']:
        assert banned not in text,(name,'unwanted controls',banned)
    for group in [('SECTION ONE','ANALYSIS START'),('ANALYSIS START','ANALYSIS END'),
                  ('CHART TITLE','CHART BOTTOM','LEGEND A','LEGEND END'),
                  ('MONTHLY START','MONTHLY END'),('CARD A','82.93'),('CARD B','12.67'),('CARD C','4.82'),('CARD D','8.71')]:
        assert any(all(canonical(x) in p for x in group) for p in pages),(name,'split content',group)
    for value in ['处罚结案案件组卷率','长沙99.94%','上饶61.84%','1.62倍','ENDREPORT']:
        assert canonical(value) in text,(name,'missing text',value)
    if name!='Long':
        width,height=(841.89,595.28) if name=='A4-landscape' else (595.28,841.89)
        for page in reader.pages:
            assert abs(float(page.mediabox.width)-width)<1 and abs(float(page.mediabox.height)-height)<1
        assert 'EXPLICITPAGE' in pages[-1]
    else: assert len(pages)==1
    print(name,len(pages),'pages')
    checks.append({'file':name,'pages':len(pages),'controls_hidden':True,'content_groups_intact':True,'text_preserved':True})
(root/'pdf-validation.json').write_text(json.dumps({'passed':True,'checks':checks},ensure_ascii=False,indent=2),encoding='utf-8')
