"""Set the Windows Explorer version properties from the server release metadata."""
import ctypes
import json
import struct
import sys
from ctypes import wintypes
from pathlib import Path

def utf16(text):
    return (text + '\0').encode('utf-16le')

def block(name, value=b'', children=(), text=False):
    content = bytearray(struct.pack('<3H', 0, len(value)//2 if text else len(value), int(text)))
    content.extend(utf16(name))
    content.extend(b'\0' * (-len(content) % 4))
    content.extend(value)
    for child in children:
        content.extend(b'\0' * (-len(content) % 4))
        content.extend(child)
    struct.pack_into('<H', content, 0, len(content))
    return bytes(content)

def version_info(version):
    parts = [int(n) for n in version.split('.')]
    if len(parts) != 3 or any(n < 0 or n > 65535 for n in parts):
        raise ValueError('Expected major.minor.patch')
    high, low = parts[0] << 16 | parts[1], parts[2] << 16
    fixed = struct.pack('<13I', 0xFEEF04BD, 0x10000, high, low, high, low,
                        0x3f, 0, 0x40004, 1, 0, 0, 0)
    fields = {'FileDescription':'PDF 文件工坊', 'ProductName':'PDF 文件工坊',
              'FileVersion':version, 'ProductVersion':version, 'OriginalFilename':'HTML转PDF.exe'}
    table = block('080404B0', children=[block(k,utf16(v),text=True) for k,v in fields.items()], text=True)
    strings = block('StringFileInfo', children=[table], text=True)
    translation = block('Translation', struct.pack('<HH', 0x0804, 1200))
    variables = block('VarFileInfo', children=[translation], text=True)
    return block('VS_VERSION_INFO', fixed, [strings, variables])

def stamp(exe):
    version = json.loads((Path(__file__).resolve().parents[1] / 'container/release.json').read_text(encoding='utf-8'))['version']
    resource = version_info(version)
    kernel = ctypes.WinDLL('kernel32',use_last_error=True)
    begin = kernel.BeginUpdateResourceW
    begin.argtypes, begin.restype = [wintypes.LPCWSTR, wintypes.BOOL], wintypes.HANDLE
    update = kernel.UpdateResourceW
    update.argtypes = [wintypes.HANDLE,ctypes.c_void_p,ctypes.c_void_p,wintypes.WORD,ctypes.c_void_p,wintypes.DWORD]
    end = kernel.EndUpdateResourceW
    end.argtypes = [wintypes.HANDLE, wintypes.BOOL]
    handle = begin(str(exe.resolve()), False)
    if not handle:
        raise ctypes.WinError(ctypes.get_last_error())
    if not update(handle, 16, 1, 0x0804, resource, len(resource)):
        error = ctypes.get_last_error()
        end(handle, True)
        raise ctypes.WinError(error)
    if not end(handle, False):
        raise ctypes.WinError(ctypes.get_last_error())

if __name__ == '__main__':
    stamp(Path(sys.argv[1]))
