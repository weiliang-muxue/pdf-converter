"""Compare actual chart PDF pixels and text with the original browser rendering."""
import json, sys, unicodedata
from pathlib import Path
from PIL import Image
from pypdf import PdfReader
import pypdfium2 as pdfium

root = Path(sys.argv[1])
source = Image.open(root / '图表-原HTML.png').convert('RGB')
palette = {'red': (204,34,68), 'green': (0,153,136), 'blue': (51,102,221),
           'gold': (187,136,0), 'labels': (139,32,113), 'guides': (23,43,77)}
checks = []
canonical = lambda s: ''.join(unicodedata.normalize('NFKC', s).split())

def counts(im):
    histogram = im.convert('RGB').getcolors(im.width * im.height)
    return {name: sum(n for n,c in histogram if max(abs(a-b) for a,b in zip(c,color)) <= 12)
            for name,color in palette.items()}

def compare(label, original, rendered, colors, tolerance=.22):
    a,b = counts(original), counts(rendered)
    for color in colors:
        assert a[color] > 80, (label, 'reference lacks color', color, a)
        assert abs(b[color]/a[color]-1) < tolerance, (label, color, a[color], b[color])
    checks.append(label)

for name, expected_pages in [('图表-A4', 2), ('图表-长页', 1)]:
    path = root / (name+'.pdf')
    reader = PdfReader(path)
    assert len(reader.pages) == expected_pages, (name, len(reader.pages))
    text = canonical('\n'.join(p.extract_text() for p in reader.pages))
    expected = ['RED TEXT MMM', 'GREEN TEXT MMM', 'BLUE TEXT MMM', 'DUAL PIE',
                'SINGLE PIE', 'LINE CHART', 'BAR CHART', 'SERIES RED', 'SERIES GREEN',
                'BAR RED', 'BAR GREEN', 'JAN', 'JUN', 'FOOTER ICONS / END OF CHARTS']
    expected += [side+label for side in ['L. ', 'R. ']
                 for label in ['ALPHA 42%', 'BETA 28%', 'GAMMA 18%', 'DELTA 12%']]
    for value in expected:
        assert canonical(value) in text, (name, 'missing or truncated text', value)
    checks.append(name+': all outer pie labels, titles, legends and footer text')
    doc = pdfium.PdfDocument(path)
    pages = []
    for i in range(len(doc)):
        page = doc[i]
        bitmap = page.render(scale=1280/page.get_width())
        im = bitmap.to_pil().convert('RGB'); pages.append(im)
        im.save(root / (name+'-page'+str(i+1)+'.png'))
        bitmap.close(); page.close()
    doc.close()
    compare(name+': original text colors', source.crop((0,0,1280,100)), pages[0].crop((0,0,1280,100)), ['red','green','blue','labels'], .35)
    compare(name+': dual pies and leader lines', source.crop((0,100,1280,570)), pages[0].crop((0,100,1280,570)), list(palette), .3)
    compare(name+': single pie and SVG line chart', source.crop((0,570,1280,1030)), pages[0].crop((0,570,1280,1030)), ['red','green','blue','gold'], .22)
    compare(name+': SVG bars', source.crop((0,1030,1280,1500)), pages[0].crop((0,1030,1280,1500)), ['red','green'], .18)
    canvas_y = 0 if expected_pages == 2 else 1620
    canvas_page = pages[-1]
    compare(name+': complete Canvas bars and line', source.crop((0,1620,1280,2180)), canvas_page.crop((0,canvas_y,1280,canvas_y+560)), ['blue','gold'], .18)
    compare(name+': complete footer icons', source.crop((25,2180,155,2280)), canvas_page.crop((25,canvas_y+560,155,canvas_y+660)), ['red','green'], .18)
    if expected_pages == 2:
        assert counts(pages[0].crop((0,1630,1280,1795)))['blue'] < 20, 'Canvas chart still split across A4 pages'
        checks.append(name+': chart fits wholly on the next sheet')

(root/'chart-pdf-verification.json').write_text(json.dumps({'passed':True,'checks':checks},ensure_ascii=False,indent=2)+'\n',encoding='utf-8',newline='\n')
print(json.dumps({'passed':True,'chart_pdf_checks':len(checks)}))
