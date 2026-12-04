"""Synthetic offline fixtures, including store-only RAR4/RAR5 archives.
RAR5 format: https://www.rarlab.com/technote.htm
Only needed by maintainers; never run during deployment.
"""
from pathlib import Path
import os, struct, subprocess, zipfile, zlib

root=Path(__file__).resolve().parent/'container-smoke/fixtures'
assets={
    'pages/extra.htm': b'<!doctype html><h1>SECOND ARCHIVE DOCUMENT</h1>',
    'pages/archive.html': b'<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="../style.css"><h1>ARCHIVE STYLED</h1><div class="grid"><div>LEFT</div><div>RIGHT</div></div><img src="../mark.svg"><script src="../app.js"></script>',
    'style.css': b'body{margin:0;font-family:Arial}h1{background:#167caa;color:white;padding:40px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:24px}.grid div{background:#ffcc55;height:200px}img{width:160px;height:80px}',
    'app.js': b"document.body.append('LOCAL SCRIPT READY')",
    'mark.svg': b'<svg xmlns="http://www.w3.org/2000/svg" width="160" height="80"><rect width="160" height="80" fill="#d12555"/></svg>',
}
with zipfile.ZipFile(root/'html.zip','w',zipfile.ZIP_DEFLATED) as z:
    for name,data in assets.items(): z.writestr(name,data)

def vint(value):
    result=bytearray()
    while value>=128: result.append((value&127)|128);value>>=7
    result.append(value);return bytes(result)
def rar5block(body,data=b''):
    header=vint(len(body))+body
    return struct.pack('<I',zlib.crc32(header))+header+data
rar5=b'Rar!\x1a\x07\x01\x00'+rar5block(bytes([1,0,0]))
for name,data in assets.items():
    encoded=name.encode()
    fields=bytes([2,2])+vint(len(data))+bytes([4])+vint(len(data))+bytes([0])+struct.pack('<I',zlib.crc32(data))+bytes([0,0])+vint(len(encoded))+encoded
    rar5+=rar5block(fields,data)
rar5+=rar5block(bytes([5,0,0]));(root/'html-rar5.rar').write_bytes(rar5)
def rar4block(kind,flags,body,data=b''):
    header=struct.pack('<BHH',kind,flags,7+len(body))+body
    return struct.pack('<H',zlib.crc32(header)&65535)+header+data
rar4=b'Rar!\x1a\x07\x00'+rar4block(0x73,0,bytes(6))
for name,data in assets.items():
    encoded=name.encode('ascii')
    fields=struct.pack('<IIBIIBBHI',len(data),len(data),2,zlib.crc32(data),0,20,0x30,len(encoded),0x20)+encoded
    rar4+=rar4block(0x74,0x8000,fields,data)
rar4+=rar4block(0x7b,0,b'');(root/'html-rar4.rar').write_bytes(rar4)
work=Path(os.environ['TEMP'])/'html-fixtures'
work.mkdir(parents=True,exist_ok=True)
for name,data in assets.items():
    target=work/name;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(data)
seven=os.environ['PDF_TOOL_ARCHIVER']
subprocess.run([seven,'a','-t7z',str(root/'html.7z'),'.','-mx=5','-y'],cwd=work,check=True,stdout=subprocess.DEVNULL)
for name in ['html.zip','html.7z','html-rar4.rar','html-rar5.rar']:
    subprocess.run([seven,'t',str(root/name)],cwd=work,check=True,stdout=subprocess.DEVNULL)
print('Validated ZIP, 7Z, RAR4 and RAR5 HTML fixtures')
