"""Exercise the Windows EXE's A4 conversion with synthetic page-boundary cases."""
import argparse
import io
import json
import os
from pathlib import Path
import re
import subprocess
import time
from urllib.request import build_opener, ProxyHandler, Request
from zipfile import ZipFile

import pypdfium2 as pdfium


def fixture():
    style = """
    *{box-sizing:border-box}body{margin:0;font:16px/22px Arial,"Microsoft YaHei",sans-serif}
    .case{break-before:page;padding:0 16px}.pad{display:flex;align-items:end;border-bottom:1px solid #cee2f6}
    .note{border-radius:8px;border-left:3px solid #6595cc;background:#eff5fc;padding:6px 10px;break-inside:avoid}
    .badge{display:inline-block;border-radius:8px;padding:0 8px;color:white;background:#467cae}
    .note p{margin:0;line-height:22px}.metrics{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;break-inside:avoid}
    .tiles{display:flex;flex-wrap:wrap;gap:8px;break-inside:avoid}.tiles .metric-card{flex:1 1 30%}
    .frame{padding:4px;border:1px solid #cad8e8;border-radius:6px;break-inside:avoid}
    .metric-card{min-height:90px;padding:8px;display:flex;flex-direction:column;justify-content:space-between;border-left:3px solid #126ab7}
    .chart-card{border:1px solid #d6e1ee;margin:0;padding:4px}figure svg{display:block;width:100%;height:150px}
    h3,figcaption{margin:0;font:16px/22px Arial}.case:first-of-type{break-before:auto}
    """
    def note(key, badge='图表分析'):
        rows = '<br>'.join(f'{key}-L{i} 业务分析说明' for i in range(1, 8))
        return f'<div class="note"><span class="badge">{badge}</span><p>{rows}</p></div>'

    def cards(key, kind):
        items = ''.join(f'<div class="metric-card"><b>{key}-C{i} 统计数量</b>'
                        f'<span>{i}.18 万</span><span>{key}-E{i} 同比 3.5%</span></div>'
                        for i in range(1, 10))
        return f'<div class="frame"><div class="{kind}">{items}</div></div>'

    def chart(key):
        return (f'<figure class="chart-card"><h3>{key}-TITLE 业务趋势</h3>'
                '<svg viewBox="0 0 700 150"><path d="M5 110 L280 16 L475 100 L690 34" '
                'stroke="#2865ad" fill="none" stroke-width="5"/></svg>'
                f'<figcaption>{key}-LEGEND 图例</figcaption></figure>')

    cases = [('GRID', 875, cards('GRID', 'metrics')), ('FLEX', 915, cards('FLEX', 'tiles')),
             ('ROOM', 986, note('ROOM')), ('TINY', 1070, note('TINY','本节分析')),
             ('WHOLE', 855, note('WHOLE')), ('ROWTOO', 1045, cards('ROWTOO','metrics')),
             ('TWOPLOTS', 855, '<div class="frame">'+chart('ONE')+chart('TWO')+'</div>'),
             ('CHART', 995, chart('CHART')), ('NEAR', 993, cards('NEAR','tiles')),
             ('SEPARATOR', 615, chart('PREV')+'<div style="break-after:page"></div>'
              +'<div style="break-before:page">'+note('AFTER')+'</div>')]
    body = ''.join(f'<section class="case"><div class="pad" style="height:{height}px">'
                   f'{key}-LEAD</div>{content}</section>' for key,height,content in cases)
    return ('<!doctype html><meta charset="utf-8"><style>'+style+'</style>'+body).encode()


def convert(exe, browser, report):
    with subprocess.Popen([str(exe),'--no-browser','--listen','127.0.0.1:0'],
                          env={**os.environ,'PDF_TOOL_HTML_ENGINE':str(browser)},
                          stdout=subprocess.PIPE,stderr=subprocess.DEVNULL) as app:
        try:
            for line in app.stdout:
                match = re.search(rb'http://127\.0\.0\.1:\d+/',line)
                if match:
                    break
            else:
                raise RuntimeError('EXE exited before listening')
            base = match[0].decode()
            client = build_opener(ProxyHandler({}))
            for _ in range(120):
                with client.open(base+'word-api/status', timeout=5) as response:
                    if json.load(response)['htmlReady']:
                        break
                time.sleep(.25)
            boundary = 'desktop-pagination-input'
            payload = (f'--{boundary}\r\nContent-Disposition: form-data; name="options"\r\n\r\n'
                       f'{{"paper":"a4","autoWait":true}}\r\n--{boundary}\r\nContent-Disposition: form-data; '
                       'name="files"; filename="boundary.html"\r\nContent-Type: text/html\r\n\r\n').encode()
            request = Request(base+'word-api/html', data=payload+report+f'\r\n--{boundary}--\r\n'.encode(),
                              headers={'Content-Type':'multipart/form-data; boundary='+boundary,'X-PDF-Request':'1'})
            with client.open(request, timeout=90) as response, ZipFile(io.BytesIO(response.read())) as archive:
                return archive.read('boundary.pdf')
        finally:
            app.terminate()


def inspect(data, baseline):
    pages = []
    with pdfium.PdfDocument(data) as doc:
        for page in doc:
            pages.append(page.get_textpage().get_text_bounded())
    def page_of(token):
        matches = [i+1 for i,t in enumerate(pages) if token in t]
        assert len(matches)==1, (token,matches)
        return matches[0]
    report = {}
    for key in ('GRID','FLEX','ROWTOO','NEAR'):
        lead = page_of(key+'-LEAD')
        starts = [page_of(f'{key}-C{i}') for i in range(1,10)]
        ends = [page_of(f'{key}-E{i}') for i in range(1,10)]
        assert starts==ends and all(len(set(starts[i:i+3]))==1 for i in (0,3,6)), key
        report[key] = starts.count(lead)
    for key in ('ROOM','TINY','WHOLE'):
        lead = page_of(key+'-LEAD')
        lines = [page_of(f'{key}-L{i}') for i in range(1,8)]
        report[key] = lines.count(lead)
        badge = '本节分析' if key=='TINY' else '图表分析'
        assert badge in pages[lines[0]-1], (key,'orphaned heading')
        if key=='TINY':
            assert badge not in pages[lead-1] or lead==lines[0], key
    for key in ('ONE','TWO','CHART'):
        assert page_of(key+'-TITLE')==page_of(key+'-LEGEND'),key
    report['first_chart_fits'] = page_of('ONE-TITLE')==page_of('TWOPLOTS-LEAD')
    report['large_chart_moves'] = page_of('CHART-TITLE')>page_of('CHART-LEAD')
    report['continued_after_chart'] = page_of('PREV-LEGEND')==page_of('AFTER-L1')
    print(json.dumps(report),flush=True)
    if not baseline:
        assert report['GRID']==6 and report['FLEX']==3
        assert report['NEAR']==3 and report['ROWTOO']==0
        assert 2<=report['ROOM']<=5 and report['TINY']==0 and report['WHOLE']==7
        assert report['first_chart_fits'] and report['large_chart_moves'] and report['continued_after_chart']


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('exe',type=Path)
    parser.add_argument('browser',type=Path)
    parser.add_argument('output',type=Path)
    parser.add_argument('--baseline',action='store_true')
    args=parser.parse_args()
    data=convert(args.exe,args.browser,fixture())
    args.output.parent.mkdir(parents=True,exist_ok=True)
    args.output.write_bytes(data)
    inspect(data,args.baseline)
