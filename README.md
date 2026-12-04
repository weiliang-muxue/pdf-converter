# PDF 文件工坊

离线 PDF 转换工具，保留三种交付方式，当前主要交付是 K8S 独立镜像。
v1.4.1 增加 HTML 批量转同名 PDF，支持 ZIP、RAR、7Z 内的 HTML 和本地资源，默认 A4 分页。当前候选版本正在验收；稳定镜像为 v1.3.0。本次补齐图表分页及图标、文字原色检查。
v1.2.1 为上一稳定镜像；EXE、Nginx 离线包继续保留。v1.2.0 已撤回候选，请勿部署。

## 下载

[新版容器镜像](https://github.com/weiliang-muxue/pdf-converter/releases/tag/v1.3.0) · [既有 EXE / Nginx 离线包](https://github.com/weiliang-muxue/pdf-converter/releases/tag/v1.1.2)

- K8S：word-pdf-20261204203654-amd-1.4.1.tar.gz 或 word-pdf-20261204203654-arm64-1.4.1.tar.gz。
- Windows EXE：pdf-tool-windows-v1.0.3.zip，包含 Win7、Win10 程序和完整共用 Word 引擎。
- HTML/Nginx：pdf-converter-nginx-x86_64-v1.1.2.tar.gz 或 pdf-converter-nginx-aarch64-v1.1.2.tar.gz。
- 原生龙芯：pdf-tool-linux-loong64-v1.1.2.tar.gz；上游 LoongArch64 ABI，实机未验收。

每份归档提供同名 .sha256 校验文件。大体积程序和依赖在 Release 附件，维护源码在本仓库。
Nginx 和龙芯包是对原 1.0.3 程序的离线配置修订，程序本身仍显示 1.0.3。
原 EXE 支持多图排序和 Word 转换；ZIP 图片入口在 HTML/Nginx 和镜像版。

## K8S 镜像

镜像内置完整网页、转换程序、LibreOffice、Chromium、中文字体和运行库，运行期间无需联网下载依赖。
容器端口 8080，通过现有 Service/SLB 暴露后访问 IP:端口，无需宿主机 Nginx。

- x86_64 节点选择 word-pdf-20261204203654-amd-1.4.1:latest；aarch64 节点选择 word-pdf-20261204203654-arm64-1.4.1:latest。
- amd 名称对应实际 amd64/x86_64 架构，arm64 对应 aarch64。Docker 完整引用仍带默认标签 :latest。
- 两种镜像功能相同，只对应服务器 CPU；Win7、Win10、信创客户端访问同一个网址。
- 不配置外部 volumeMounts、hostPath、PVC 或共享目录。临时文件使用 Pod 自身可写层，不启用 readOnlyRootFilesystem。
- 镜像上传到所有候选节点可访问的内网镜像仓库；扩容不需要往各台 ECS 上传文件。
- SLB/K8S 负责流量分发，应用不加入轮询、共享结果状态或会话粘滞。

Word PDF 和 HTML 批量 PDF 结果在同一次上传请求中直接返回，浏览器下载使用本地 Blob，不再请求原 Pod。
上传文件、转换结果和引擎临时配置在请求完成、失败或取消后清理。
每个 Pod 同时执行一个 Word、HTML 或压缩包解压任务，繁忙时返回明确提示，可按负载扩容。

健康接口为 /healthz 和 /readyz；启动时真实转换测试 HTML 和 Word 后才就绪。
收到 SIGTERM 时撤销就绪并等待在途请求，建议 terminationGracePeriodSeconds 为 400，代理超时至少 360 秒。
强制杀死 Pod 的在途请求仍需重试；已经返回浏览器的 PDF 不受影响。

[完整镜像接入参数](源码/container/镜像说明.txt) · [原生 Linux 验收](https://github.com/weiliang-muxue/pdf-converter/actions/workflows/container-smoke.yml)

## 网页功能

HTML 批量转换：一次多选 HTML/HTM，或上传 ZIP、RAR4/RAR5、7Z。压缩包里的每个 HTML 单独生成同名 PDF，可单独下载或打包下载。默认 A4 分页，可切换横向和网页长页；保留网页样式、背景与可选取文字。
CSS、图片、字体和脚本需内嵌或保持相对路径随压缩包提供，不联网下载。缺少资源会逐项提示，其他成功结果继续可下载；同名 PDF 提示重命名，避免覆盖。
最多 50 个 HTML，总输入/展开资源各 200 MB，单文件 50 MB。每页限 45 秒，整批限 5 分钟。每次完成、失败或取消后清理服务器临时文件。
不支持 iframe、需要登录的网页和外部网络资源。缺少原字体可能替代；A4 会按纸张缩放分页。此功能须使用 v1.4.1 完整镜像，旧 EXE/Nginx 离线包保持原功能。

新增 PDF 合并：一次选择或分批添加多个 PDF，拖动、上下移动、填写文件序号或按数字名称排序，按列表拼接整份文档，保留文件内部页序。文字保持可选取，不转为图片。
最多 200 个文件、总计 200 MB、1000 页；单个最大 50 MB。支持取消和重新合并。全部在浏览器内处理，不上传、不新增服务器存储。
不支持加密 PDF；可填写表单和数字签名文档需先打印为普通 PDF。原书签、附件不合并。

镜像版支持 ZIP、RAR4/RAR5、7Z，包内图片按数字名称排列，例如 1、2、3、10；多图支持拖动、上下移动和修改页码。
PDF 按当前列表顺序生成。图片和 ZIP 在浏览器处理；RAR/7Z 单请求解压后返回图片，不保留上传文件。
DOC/DOCX 通过内网服务器转换为 PDF。页面及脚本均在包内，不使用 CDN 或在线转换服务。

## 原 EXE 和 Nginx 方式

EXE 压缩包需完整解压，保留共用 LibreOffice 目录。Win7 SP1 离线补丁也在包内。
Nginx 包按服务器 uname -m 选择架构，完整解压后放置 index.html，并运行随包启动脚本。
RAR/7Z 是 v1.2.x 容器新增功能，不能只替换旧 Nginx 包的 HTML 来启用。
原 Nginx 方案需要已有 Nginx 及 root/sudo 权限；其原下载方式不用于 K8S 多副本交付。

[原 Nginx 部署说明](html/使用说明.txt) · [阿里云 Linux 3 验证范围](html/阿里云Linux3验证说明.txt)

## 源码和验证范围

Go 服务、构建和测试脚本位于“源码”；网页可编辑源位于“html/网站文件”；Linux 入口和依赖清单位于“exe/信创Linux”。

两种架构各连续验证 100 个 ZIP/RAR4/RAR5/7Z 请求，包括加密包拒绝；验证上传中断清理、DOC/DOCX、无外部挂载及禁网运行。真实浏览器验证图片和 PDF 文件顺序、PDF 合并及取消、Word 隐藏就绪提示、下载、中文 Word、手机布局及无外部请求；独立核对合并后的文字、页序、页面尺寸和旋转。
当前镜像已修复 LibreOffice 配置激活和官方启动器入口；默认配置在禁网、非 root、零外部挂载条件下通过真实 DOC/DOCX 转换、取消清理和正常退出验收。

[v1.3.0 最终验收运行记录](https://github.com/weiliang-muxue/pdf-converter/actions/runs/46557249008) · [v1.3.0 完整验收证据](源码/测试证据/容器-v1.3.0/validation.json)
实际 Alibaba Cloud Linux 3/K8S/SLB、Win7 和龙芯硬件未连接验收，不把静态兼容性检查当作实机认证。

[构建与验证说明](源码/README.md) · [第三方组件说明](源码/THIRD_PARTY_NOTICES.txt)
