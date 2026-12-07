# PDF 文件工坊

Windows x64 离线 EXE 和 Linux 服务器镜像共用网页、转换程序和版本配置。当前版本 **1.4.2**，服务器镜像提供 AMD64 和 ARM64。

完整离线包见 [v1.4.2 发布附件](https://github.com/weiliang-muxue/pdf-converter/releases/tag/v1.4.2)，每份包均附 SHA-256 校验文件。[本地打包验收记录](源码/测试证据/容器-v1.4.2/local-validation.json)记录了 Windows 实测结果，以及两份镜像与原生 Linux CI 产物的散列比对。

| 功能 | 用法 |
| --- | --- |
| HTML 转 PDF | 选择一份或多份 HTML/HTM，或包含相对路径资源的 ZIP、RAR、7Z。自动绘制图表并按 A4 分页，可下载或打印。 |
| 压缩包转 PDF | 从 ZIP、RAR、7Z 中导入图片并生成 PDF。 |
| 多图转 PDF | 调整图片顺序、纸张和边距后生成 PDF。 |
| Word 转 PDF | 使用随包提供的 LibreOffice 转换 DOC、DOCX。 |
| PDF 合并 | 调整文件顺序，将多个 PDF 合为一份。 |

### Windows

完整解压 `PDF工具-Windows-x64-v1.4.2.zip`（GitHub 附件名为 `pdf-tool-windows-x64-v1.4.2.zip`，内容相同），双击 `HTML转PDF.exe`。网页在本机回环地址打开，文件由本机处理。关闭最后一个工具标签页约 5 秒后程序退出。HTML 渲染使用电脑上已安装的 Google Chrome 或 Microsoft Edge。

### 服务器

按 CPU 架构选择一个镜像。AMD64 的导入和启动命令如下。

```sh
docker load -i word-pdf-20261206162000-amd-1.4.2.tar.gz
docker run -d --name pdf-tool --restart unless-stopped -p 8080:8080 word-pdf-20261206162000-amd-1.4.2:latest
```

ARM64 使用 `word-pdf-20261206162000-arm64-1.4.2.tar.gz`，启动命令的镜像名也将 `-amd-` 改为 `-arm64-`。浏览器访问 `http://服务器地址:8080/`，或通过 `/#html` 直接进入 HTML 转换。关闭浏览器后服务器继续运行。镜像已包含 Chromium、LibreOffice、字体和解压引擎。

HTML 的字体、图片、脚本和图表数据需内嵌或随压缩包提供，转换时只读取随文件提供的资源。结果使用 PDF 阅读器或页面上的「打印」按钮打印。源码构建入口见 [构建说明](源码/README.md)。
