package main

import (
	"archive/zip"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"hash/crc32"
	"io"
	"mime"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	"golang.org/x/text/encoding/simplifiedchinese"
)

const htmlMaxFiles = 50
const htmlMaxFile = 50 << 20

type htmlResult struct {
	Name   string `json:"name"`
	Output string `json:"output,omitempty"`
	Error  string `json:"error,omitempty"`
}
type htmlReport struct {
	Results []htmlResult `json:"results"`
}

func isHTML(name string) bool {
	ext := strings.ToLower(path.Ext(name))
	return ext == ".html" || ext == ".htm"
}
func validHTMLPath(name string) bool {
	if name == "" || !utf8.ValidString(name) || len(name) > 1024 || strings.HasPrefix(name, "/") || strings.ContainsAny(name, "\\:\x00\r\n") {
		return false
	}
	for _, part := range strings.Split(strings.TrimSuffix(name, "/"), "/") {
		if part == "" || part == "." || part == ".." {
			return false
		}
	}
	return true
}
func htmlZipName(f *zip.File) (string, error) {
	name := f.Name
	if f.NonUTF8 {
		validExtra := false
		for rest := f.Extra; len(rest) >= 4; {
			id, n := binary.LittleEndian.Uint16(rest), int(binary.LittleEndian.Uint16(rest[2:]))
			rest = rest[4:]
			if n > len(rest) {
				return "", errors.New("ZIP 文件目录损坏")
			}
			if id == 0x7075 && n >= 5 && rest[0] == 1 && binary.LittleEndian.Uint32(rest[1:]) == crc32.ChecksumIEEE([]byte(f.Name)) {
				name = string(rest[5:n])
				validExtra = true
				break
			}
			rest = rest[n:]
		}
		if !validExtra && !utf8.ValidString(name) {
			decoded, err := simplifiedchinese.GB18030.NewDecoder().Bytes([]byte(name))
			if err != nil {
				return "", err
			}
			name = string(decoded)
		}
	}
	if !validHTMLPath(name) {
		return "", errors.New("ZIP 含有不支持的文件路径")
	}
	return name, nil
}
func loadHTMLZip(ctx context.Context, input, dir string, remaining int64) (map[string]htmlAsset, []string, error) {
	z, err := zip.OpenReader(input)
	if err != nil {
		return nil, nil, errors.New("无法读取 ZIP，请确认文件完整且未加密")
	}
	defer z.Close()
	if len(z.File) > 2000 {
		return nil, nil, errors.New("ZIP 最多包含 2000 个目录项")
	}
	assets := map[string]htmlAsset{}
	seen := map[string]bool{}
	var names []string
	var total int64
	for i, f := range z.File {
		if err = ctx.Err(); err != nil {
			return nil, nil, err
		}
		name, e := htmlZipName(f)
		if e != nil {
			return nil, nil, e
		}
		key := strings.ToLower(strings.TrimSuffix(name, "/"))
		if seen[key] {
			return nil, nil, errors.New("ZIP 含重复路径")
		}
		seen[key] = true
		if f.Mode()&os.ModeSymlink != 0 || (!f.FileInfo().IsDir() && !f.Mode().IsRegular()) {
			return nil, nil, errors.New("ZIP 不支持链接或特殊文件")
		}
		if f.FileInfo().IsDir() {
			continue
		}
		if f.Flags&1 != 0 || f.UncompressedSize64 > htmlMaxFile || total+int64(f.UncompressedSize64) > remaining {
			return nil, nil, errors.New("ZIP 不支持加密文件，单文件限 50 MB，解压总计限 200 MB")
		}
		target := filepath.Join(dir, fmt.Sprintf("asset-%d", i))
		reader, e := f.Open()
		if e != nil {
			return nil, nil, e
		}
		out, e := os.Create(target)
		if e != nil {
			reader.Close()
			return nil, nil, e
		}
		n, e := io.Copy(out, io.LimitReader(reader, htmlMaxFile+1))
		reader.Close()
		closeErr := out.Close()
		if e != nil || closeErr != nil || n != int64(f.UncompressedSize64) || n > htmlMaxFile {
			return nil, nil, errors.New("ZIP 文件损坏或解压内容超过限制")
		}
		total += n
		assets[name] = htmlAsset{target, n}
		if isHTML(name) {
			if n == 0 {
				return nil, nil, errors.New("HTML 文件不能为空")
			}
			names = append(names, name)
		}
	}
	return assets, names, nil
}
func readHTMLBatch(ctx context.Context, w http.ResponseWriter, r *http.Request, dir string) ([]htmlDocument, htmlOptions, error) {
	options := htmlOptions{Paper: "a4", Width: 0, WaitMS: 1000}
	r.Body = http.MaxBytesReader(w, r.Body, maxUpload+(1<<20))
	reader, err := r.MultipartReader()
	if err != nil {
		return nil, options, errors.New("请选择 HTML 文件或资源压缩包")
	}
	var docs []htmlDocument
	var size, expandedSize int64
	count := 0
	optionSeen := false
	for {
		part, e := reader.NextPart()
		if e == io.EOF {
			break
		}
		if e != nil {
			return nil, options, errors.New("无法读取文件，请确认总计不超过 200 MB")
		}
		if e = ctx.Err(); e != nil {
			part.Close()
			return nil, options, e
		}
		if part.FormName() == "options" && part.FileName() == "" && !optionSeen {
			optionSeen = true
			data, e := io.ReadAll(io.LimitReader(part, 4097))
			part.Close()
			if e != nil || len(data) > 4096 || json.Unmarshal(data, &options) != nil {
				return nil, options, errors.New("页面设置无效")
			}
			continue
		}
		_, params, e := mime.ParseMediaType(part.Header.Get("Content-Disposition"))
		name := params["filename"]
		count++
		if e != nil || part.FormName() != "files" || !validHTMLPath(name) || strings.Contains(name, "/") || count > htmlMaxFiles {
			part.Close()
			return nil, options, errors.New("请选择有效文件，一次最多 50 个 HTML 或压缩包")
		}
		format := strings.ToLower(strings.TrimPrefix(path.Ext(name), "."))
		isZip := format == "zip" || format == "rar" || format == "7z"
		if !isZip && !isHTML(name) {
			part.Close()
			return nil, options, errors.New("仅支持 HTML、HTM 或包含页面资源的 ZIP、RAR、7Z")
		}
		limit := int64(htmlMaxFile)
		if isZip {
			limit = maxUpload
		}
		target := filepath.Join(dir, fmt.Sprintf("input-%d", count))
		out, e := os.Create(target)
		if e != nil {
			part.Close()
			return nil, options, e
		}
		n, e := io.Copy(out, io.LimitReader(part, limit+1))
		closeErr := out.Close()
		part.Close()
		size += n
		if e != nil || closeErr != nil || n == 0 || n > limit || size > maxUpload {
			return nil, options, errors.New("文件为空或超过限制：HTML 单个 50 MB，本批次总计 200 MB")
		}
		assets := map[string]htmlAsset{name: {target, n}}
		names := []string{name}
		if isZip {
			assetDir := filepath.Join(dir, fmt.Sprintf("zip-%d", count))
			if e = os.Mkdir(assetDir, 0700); e != nil {
				return nil, options, e
			}
			assets, names, e = loadHTMLArchive(ctx, target, assetDir, format, maxUpload-expandedSize)
			if e != nil {
				return nil, options, e
			}
		}
		for _, asset := range assets {
			expandedSize += asset.Size
		}
		if expandedSize > maxUpload {
			return nil, options, errors.New("本批次所有资源解压后总计不能超过 200 MB")
		}
		for _, source := range names {
			base := path.Base(source)
			output := strings.TrimSuffix(base, path.Ext(base)) + ".pdf"
			docs = append(docs, htmlDocument{source, output, assets})
		}
		if len(docs) > htmlMaxFiles {
			return nil, options, errors.New("本批次最多转换 50 个 HTML，请分批选择")
		}
	}
	if len(docs) == 0 {
		return nil, options, errors.New("没有找到 HTML 文件")
	}
	if (options.Paper != "a4" && options.Paper != "long") || (options.Width != 0 && (options.Width < 600 || options.Width > 2400)) || options.WaitMS < 0 || options.WaitMS > 10000 {
		return nil, options, errors.New("页面设置无效：宽度 600–2400 像素，等待 0–10000 毫秒")
	}
	seen := map[string]bool{}
	var expanded int64
	counted := map[string]bool{}
	for _, doc := range docs {
		key := strings.ToLower(doc.Output)
		if seen[key] {
			return nil, options, fmt.Errorf("存在同名输出 %s，请先修改对应 HTML 文件名", doc.Output)
		}
		seen[key] = true
		if strings.ContainsAny(doc.Output, "<>:\"/\\|?*\x00\r\n") || len(doc.Output) > 240 {
			return nil, options, errors.New("HTML 文件名含不支持的字符或过长，请重命名")
		}
		for _, asset := range doc.Assets {
			if !counted[asset.File] {
				expanded += asset.Size
				counted[asset.File] = true
			}
		}
	}
	if expanded > maxUpload {
		return nil, options, errors.New("本批次所有资源解压后总计不能超过 200 MB")
	}
	return docs, options, nil
}
func (a *application) htmlReady() bool { a.mu.Lock(); defer a.mu.Unlock(); return a.htmlInitialized }
func (a *application) convertHTML(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, "POST") {
		return
	}
	if !a.htmlReady() {
		fail(w, 503, "HTML 转换引擎未就绪，请使用包含 HTML 引擎的新镜像")
		return
	}
	select {
	case a.busy <- struct{}{}:
		defer func() { <-a.busy }()
	default:
		fail(w, 429, "正在处理其他任务，请稍后重试")
		return
	}
	dir, err := os.MkdirTemp(a.root, "html-")
	if err != nil {
		fail(w, 500, "无法创建转换目录")
		return
	}
	defer os.RemoveAll(dir)
	ctx, cancel := context.WithTimeout(r.Context(), 300*time.Second)
	defer cancel()
	docs, options, err := readHTMLBatch(ctx, w, r, dir)
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	archive := filepath.Join(dir, "results.zip")
	f, err := os.Create(archive)
	if err != nil {
		fail(w, 500, "无法创建结果文件")
		return
	}
	defer f.Close()
	z := zip.NewWriter(f)
	defer z.Close()
	report := htmlReport{Results: make([]htmlResult, 0, len(docs))}
	var outputSize int64
	for i, doc := range docs {
		if r.Context().Err() != nil {
			return
		}
		result := htmlResult{Name: doc.Name}
		work := filepath.Join(dir, fmt.Sprintf("render-%d", i))
		err = os.Mkdir(work, 0700)
		output := filepath.Join(work, "output.pdf")
		if err == nil {
			if ctx.Err() != nil {
				err = errors.New("本批次处理超过 5 分钟，请分批重试剩余文件")
			} else {
				err = renderHTMLPDF(ctx, doc, options, work, output)
			}
		}
		if err == nil {
			st, e := os.Stat(output)
			if e != nil {
				err = e
			} else if outputSize+st.Size() > maxUpload {
				err = errors.New("本批次 PDF 总计超过 200 MB，请分批转换")
			} else {
				src, e := os.Open(output)
				if e != nil {
					err = e
				} else {
					entry, e := z.CreateHeader(&zip.FileHeader{Name: doc.Output, Method: zip.Store})
					if e == nil {
						_, e = io.Copy(entry, src)
					}
					src.Close()
					if e != nil {
						fail(w, 500, "打包转换结果失败")
						return
					}
					outputSize += st.Size()
					result.Output = doc.Output
				}
			}
		}
		if err != nil {
			if errors.Is(err, context.DeadlineExceeded) {
				result.Error = "页面处理超时，请简化页面或分批转换"
			} else {
				result.Error = err.Error()
			}
		}
		report.Results = append(report.Results, result)
		os.RemoveAll(work)
	}
	entry, err := z.Create("转换结果.json")
	if err == nil {
		err = json.NewEncoder(entry).Encode(report)
	}
	if err == nil {
		err = z.Close()
	}
	if err == nil {
		err = f.Close()
	}
	if err != nil {
		fail(w, 500, "无法生成结果压缩包")
		return
	}
	src, err := os.Open(archive)
	if err != nil {
		fail(w, 500, "无法读取转换结果")
		return
	}
	defer src.Close()
	st, err := src.Stat()
	if err != nil {
		fail(w, 500, "无法读取转换结果")
		return
	}
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Disposition", `attachment; filename="html-pdfs.zip"`)
	w.Header().Set("Content-Length", fmt.Sprint(st.Size()))
	_, _ = io.Copy(w, src)
}
func (a *application) probeHTML(ctx context.Context) error {
	if !htmlEnginePresent() {
		return errors.New("bundled HTML engine not found")
	}
	dir, err := os.MkdirTemp(a.root, "html-startup-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	data := []byte("<!doctype html><meta charset=utf-8><h1>HTML readiness</h1>")
	input := filepath.Join(dir, "probe.html")
	if err = os.WriteFile(input, data, 0600); err != nil {
		return err
	}
	return renderHTMLPDF(ctx, htmlDocument{"probe.html", "probe.pdf", map[string]htmlAsset{"probe.html": {input, int64(len(data))}}}, htmlOptions{Paper: "a4", Width: 1280}, dir, filepath.Join(dir, "probe.pdf"))
}
