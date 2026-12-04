"""Build-only Chromium/tini overlay; deployed images never download packages."""
from pathlib import Path
import argparse, concurrent.futures, copy, hashlib, io, json, lzma, os, posixpath, re, tarfile
from build_linux_offline import download, fields, ar_data
P=Path(__file__).resolve().parents[2]
CACHE=P/'临时文件/container-v1.4.0/chromium-packages'
OUT=P/'制作资料/HTML引擎离线依赖'
MANIFEST=P/'源码/third_party/chromium'
SOURCES=[('https://deb.debian.org/debian/','bookworm'),('https://deb.debian.org/debian/','bookworm-updates'),('https://security.debian.org/debian-security/','bookworm-security')]
def version_key(v):
    # Bookworm updates preserve the same upstream/epoch; numeric revision tokens
    # avoid lexicographic deb12u9 > deb12u10 and 156 > 160 mistakes.
    return tuple((1,int(x)) if x.isdigit() else (0,x) for x in re.findall(r'\d+|\D+',v))
def index(arch):
    packages={};indexes=[]
    for base,suite in SOURCES:
        url=base+f'dists/{suite}/main/binary-{arch}/Packages.xz'
        f=download(url,CACHE/f'{suite}-{arch}.xz')
        indexes.append({'url':url,'sha256':hashlib.sha256(f.read_bytes()).hexdigest()})
        for paragraph in lzma.decompress(f.read_bytes()).decode().split('\n\n'):
            item=fields(paragraph)
            if 'Package' not in item or 'Filename' not in item:continue
            item['URL']=base+item['Filename']
            old=packages.get(item['Package'])
            if not old or version_key(item['Version'])>version_key(old['Version']):packages[item['Package']]=item
    return packages,indexes
def closure(packages):
    providers={}
    for name,p in packages.items():
        for v in p.get('Provides','').split(','):
            k=re.split(r'[\s:(]',v.strip())[0]
            if k:providers.setdefault(k,[]).append(name)
    selected={'chromium-headless-shell','tini'};queue=list(selected)
    while queue:
        name=queue.pop();p=packages[name]
        for group in ','.join(p.get(k,'') for k in ['Depends','Pre-Depends']).split(','):
            choices=[re.split(r'[\s:(]',v.strip())[0] for v in group.split('|') if v.strip()]
            if not choices or any(x in selected for x in choices):continue
            chosen=next((x for x in choices if x in packages),None)
            if chosen is None:chosen=next((q for x in choices for q in providers.get(x,[])),None)
            if chosen is None:raise ValueError('Dependency missing: '+name+': '+group)
            if chosen not in selected:selected.add(chosen);queue.append(chosen)
    return [packages[n] for n in sorted(selected)]
def build(arch):
    packages,indexes=index(arch);chosen=closure(packages)
    old=json.loads((P/f'exe/信创Linux/离线运行环境/runtime-{arch}.manifest.json').read_text(encoding='utf-8'))
    installed={p['Package']:p['Version'] for p in old['packages']}
    overlay=[p for p in chosen if installed.get(p['Package'])!=p['Version']]
    print(arch,'Chromium',packages['chromium-headless-shell']['Version'],len(overlay),'overlay packages',sum(int(x['Size']) for x in overlay)//1048576,'MiB download',flush=True)
    def get(p):return download(p['URL'],CACHE/'debs'/Path(p['Filename']).name,p['SHA256'])
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:files=list(ex.map(get,overlay))
    final={}
    for i,f in enumerate(files):
        with tarfile.open(fileobj=io.BytesIO(ar_data(f)),mode='r:') as t:
            for m in t:
                name=m.name.removeprefix('./').rstrip('/')
                if not name or name=='.' or name.startswith(('usr/share/man/','usr/share/locale/')):continue
                if name.startswith('/') or '..' in name.split('/'):raise ValueError('Unsafe package member')
                final[name]=i
    OUT.mkdir(parents=True,exist_ok=True);MANIFEST.mkdir(parents=True,exist_ok=True)
    dest=OUT/f'chromium-{arch}.tar.gz'
    with tarfile.open(str(dest)+'.part','w:gz',compresslevel=9,format=tarfile.PAX_FORMAT) as target:
        for i,f in enumerate(files):
            with tarfile.open(fileobj=io.BytesIO(ar_data(f)),mode='r:') as t:
                for m in t:
                    name=m.name.removeprefix('./').rstrip('/')
                    if final.get(name)!=i:continue
                    m=copy.copy(m);m.name=name;m.uid=m.gid=0;m.uname=m.gname='root';m.mode &= 0o777
                    if m.issym() and m.linkname.startswith('/'):m.linkname=posixpath.relpath(m.linkname.lstrip('/'),posixpath.dirname(name))
                    target.addfile(m,t.extractfile(m) if m.isfile() else None)
    os.replace(str(dest)+'.part',dest)
    with dest.open('rb') as stream:digest=hashlib.file_digest(stream,'sha256').hexdigest()
    metadata={'architecture':arch,'chromium_version':packages['chromium-headless-shell']['Version'],'indexes':indexes,'archive':dest.name,'sha256':digest,'bytes':dest.stat().st_size,'base_runtime_sha256':old['runtime_sha256'],'packages':[{k:p.get(k,'') for k in ['Package','Version','Source','URL','SHA256','Size']} for p in overlay]}
    (MANIFEST/f'{arch}.json').write_text(json.dumps(metadata,ensure_ascii=False,indent=2)+'\n',encoding='utf-8',newline='\n')
    print('READY',arch,dest.stat().st_size,digest,flush=True)
if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('arch',choices=['amd64','arm64']);build(parser.parse_args().arch)
