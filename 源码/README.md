# 构建 PDF 文件工坊

发布元数据位于 `container/release.json`。在项目根目录运行 `python 源码/tools/sync_container_web.py` 同步页面，再进入 `源码`，运行 `go test -mod=vendor ./...`。两种交付共用 Go 程序、嵌入的前端和 HTML 打印规则。

### Windows x64

在 PowerShell 运行 `./build-desktop.ps1`。可用 `-Go` 指定 Go 程序。打包需要 Python 3.11 或以上、项目历史发布的 `pdf-tool-windows-v1.0.3.zip` 内置 Office 运行库，以及 7-Zip 26.06 x64 的 `7z.exe` 和 `7z.dll` 所在目录。

```powershell
python tools/package_desktop.py --office-archive <Office离线包路径> --seven-zip <7z目录>
```

打包工具校验依赖散列，生成含运行库的 ZIP 与 SHA-256 文件。桌面程序监听本机回环地址，向系统请求打开默认浏览器。HTML 图表渲染单独使用已安装的 Chrome 或 Edge。

### Linux 镜像

以下命令在 `源码` 目录运行，分别将 `arch` 设为 `amd64` 和 `arm64`，`BASE_IMAGE` 指向发布配置中该架构的运行库来源镜像。构建只复用经校验的运行库层，当前代码重新编译进程序层。

```sh
version=$(python3 -c 'import json; print(json.load(open("container/release.json"))["version"])')
mkdir -p "../临时文件/container-v$version/bin"
GOOS=linux GOARCH="$arch" CGO_ENABLED=0 go build -mod=vendor -trimpath -ldflags "-s -w" -o "../临时文件/container-v$version/bin/pdf-tool-linux-$arch" .
python3 tools/build_container_images.py "$arch" --base-image "$BASE_IMAGE"
```

产物位于仓库的 `成果` 目录。对每份镜像运行 `python3 tools/verify_container_image.py <镜像文件> <arch>`，可校验散列、架构、入口、应用及依赖。服务器默认监听 8080，健康检查使用 `/healthz` 和 `/readyz`。
