"""Package the Windows GUI with the offline Office and 7-Zip runtimes."""
import argparse
import hashlib
import json
import shutil
import struct
import zipfile
from pathlib import Path

PROJECT = Path(__file__).resolve().parents[2]
SOURCE = PROJECT / '源码'
OFFICE_SHA = '5711b8cedf41976c6ef28cc78c9e59782038ff160683be81f97db3ed1a836fc4'
SEVEN_ZIP = {
    '7z.exe': 'dc0493429fe28136fcb177a0e77c9875cbb3b0bff5f2f8eeba4df302e98cef76',
    '7z.dll': '500db9eb17f3c21b729ba41dd02ecfe1823da05028c7e4ba129084cc74cc364e',
}

def digest(file):
    with file.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()

def package(office_archive, seven_zip):
    version = json.loads((SOURCE / 'container/release.json').read_text(encoding='utf-8'))['version']
    out = PROJECT / '成果' / ('PDF工具-Windows-x64-v' + version)
    exe = out / 'HTML转PDF.exe'
    binary = exe.read_bytes()
    pe = struct.unpack_from('<I', binary, 60)[0]
    if binary[pe:pe+4] != b'PE\0\0' or struct.unpack_from('<H', binary, pe+4)[0] != 0x8664 or struct.unpack_from('<H', binary, pe+24+68)[0] != 2:
        raise ValueError('Expected a Windows x64 GUI executable')
    if digest(office_archive) != OFFICE_SHA:
        raise ValueError('Unexpected offline Windows Office package')
    files = [exe]
    prefix = 'pdf-tool-windows/LibreOffice/'
    with zipfile.ZipFile(office_archive) as src:
        for entry in src.infolist():
            if not entry.filename.startswith(prefix) or entry.is_dir():
                continue
            dest = out / 'LibreOffice' / entry.filename[len(prefix):]
            dest.parent.mkdir(parents=True, exist_ok=True)
            if dest.exists():
                with src.open(entry) as payload:
                    if hashlib.file_digest(payload, 'sha256').hexdigest() == digest(dest):
                        files.append(dest)
                        continue
            pending = dest.with_suffix(dest.suffix + '.part')
            with src.open(entry) as payload, pending.open('wb') as target:
                shutil.copyfileobj(payload, target)
            pending.replace(dest)
            files.append(dest)
    if out/'LibreOffice/program/soffice.exe' not in files:
        raise ValueError('Missing Word conversion engine')
    for name, expected in SEVEN_ZIP.items():
        src = seven_zip/name
        if digest(src) != expected:
            raise ValueError('Unexpected ' + name)
        dest = out/'7zip'/name
        dest.parent.mkdir(exist_ok=True)
        if src.resolve() != dest.resolve():
            shutil.copy2(src, dest)
        files.append(dest)
    copies = {
        SOURCE/'桌面HTML测试说明.txt': '使用说明.txt',
        SOURCE/'third_party/7zip/7z2606-src.tar.xz': '7zip/7z2606-src.tar.xz',
        SOURCE/'third_party/7zip/License.txt': '7zip/License.txt',
        SOURCE/'third_party/GO_LICENSE.txt': 'licenses/GO_LICENSE.txt',
        SOURCE/'vendor/github.com/gorilla/websocket/LICENSE': 'licenses/websocket-LICENSE.txt',
        SOURCE/'vendor/golang.org/x/image/LICENSE': 'licenses/x-image-LICENSE.txt',
        SOURCE/'vendor/golang.org/x/text/LICENSE': 'licenses/x-text-LICENSE.txt',
    }
    for name in ('JSZIP-LICENSE.txt','PDF-LIB-LICENSE.txt'):
        copies[SOURCE/'standaloneweb/assets'/name] = 'licenses/' + name
    for src, relative in copies.items():
        dest = out / relative
        dest.parent.mkdir(exist_ok=True)
        shutil.copyfile(src, dest)
        files.append(dest)
    archive = out.parent / (out.name + '.zip')
    temp = archive.with_suffix('.zip.part')
    with zipfile.ZipFile(temp,'w',zipfile.ZIP_DEFLATED,compresslevel=3) as target:
        for file in sorted(files):
            target.write(file,file.relative_to(out.parent))
    with zipfile.ZipFile(temp) as built:
        if built.testzip() or built.read(exe.relative_to(out.parent).as_posix()) != binary:
            raise ValueError('Windows package verification failed')
    temp.replace(archive)
    archive.with_suffix('.zip.sha256').write_text(digest(archive)+'  '+archive.name+'\n',encoding='utf-8')
    print(archive)

if __name__ == '__main__':
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('--office-archive', type=Path, required=True)
    args.add_argument('--seven-zip', type=Path, required=True)
    options = args.parse_args()
    package(options.office_archive, options.seven_zip)
