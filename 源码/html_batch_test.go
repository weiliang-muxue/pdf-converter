package main

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"sync/atomic"
	"testing"
)

func htmlUpload(t *testing.T, files map[string][]byte, options string) *httptest.ResponseRecorder {
	t.Helper()
	a := testApp(t)
	a.standalone = true
	a.htmlInitialized = true
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	if options != "" {
		form.WriteField("options", options)
	}
	for name, data := range files {
		p, err := form.CreateFormFile("files", name)
		if err != nil {
			t.Fatal(err)
		}
		p.Write(data)
	}
	form.Close()
	request := httptest.NewRequest("POST", "/word-api/html", &body)
	request.Header.Set("Content-Type", form.FormDataContentType())
	request.Header.Set("X-PDF-Request", "1")
	rec := httptest.NewRecorder()
	a.handler().ServeHTTP(rec, request)
	entries, err := os.ReadDir(a.root)
	if err != nil || len(entries) != 0 {
		t.Fatalf("retained files: %v %v", entries, err)
	}
	return rec
}
func TestHTMLValidation(t *testing.T) {
	for _, tc := range []struct {
		name    string
		files   map[string][]byte
		options string
	}{
		{"same basename", map[string][]byte{"test.html": []byte("x"), "test.htm": []byte("y")}, ""},
		{"not HTML", map[string][]byte{"bad.txt": []byte("x")}, ""},
		{"empty", map[string][]byte{"empty.html": {}}, ""},
		{"invalid width", map[string][]byte{"test.html": []byte("x")}, `{"width":10}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := htmlUpload(t, tc.files, tc.options)
			if r.Code != 400 {
				t.Fatalf("%d %s", r.Code, r.Body.String())
			}
		})
	}
	for _, name := range []string{"../bad.html", "/bad.html", "a/../b.html", "a\\b.html", "a:b.html"} {
		if validHTMLPath(name) {
			t.Fatal(name)
		}
	}
}
func htmlResults(t *testing.T, r *httptest.ResponseRecorder) map[string][]byte {
	t.Helper()
	if r.Code != 200 {
		t.Fatalf("%d %s", r.Code, r.Body.String())
	}
	z, err := zip.NewReader(bytes.NewReader(r.Body.Bytes()), int64(r.Body.Len()))
	if err != nil {
		t.Fatal(err)
	}
	found := map[string][]byte{}
	for _, f := range z.File {
		reader, _ := f.Open()
		data, e := io.ReadAll(reader)
		reader.Close()
		if e != nil {
			t.Fatal(e)
		}
		found[f.Name] = data
	}
	return found
}
func TestHTMLBrowserBatch(t *testing.T) {
	if os.Getenv("PDF_TOOL_HTML_ENGINE") == "" {
		t.Skip("set PDF_TOOL_HTML_ENGINE for real browser integration")
	}
	html := []byte(`<!doctype html><meta charset="utf-8"><style>body{margin:0;font-family:Arial}h1{background:#16a085;color:white;padding:40px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:20px}.grid div{background:#ffcc55;height:200px}</style><h1>HTML 批量转换 FIRST</h1><div class="grid"><div>LEFT</div><div>RIGHT</div></div><script>document.body.dataset.ready='yes'</script>`)
	found := htmlResults(t, htmlUpload(t, map[string][]byte{"中文报告.html": html, "second.htm": []byte(`<!doctype html><h1>SECOND DOCUMENT</h1>`), "missing.html": []byte(`<img src="missing.png">`)}, `{"waitMS":0}`))
	var report htmlReport
	if err := json.Unmarshal(found["转换结果.json"], &report); err != nil {
		t.Fatal(err)
	}
	if len(report.Results) != 3 {
		t.Fatalf("%s", found["转换结果.json"])
	}
	for _, item := range report.Results {
		if item.Name == "missing.html" {
			if item.Error == "" {
				t.Fatal("missing resource accepted")
			}
		} else if item.Error != "" {
			t.Fatalf("%s: %s", item.Name, item.Error)
		}
	}
	for _, name := range []string{"中文报告.pdf", "second.pdf"} {
		if !bytes.HasPrefix(found[name], []byte("%PDF-")) {
			t.Fatal(name)
		}
		if dir := os.Getenv("PDF_TOOL_HTML_TEST_OUTPUT"); dir != "" {
			if err := os.WriteFile(filepath.Join(dir, name), found[name], 0600); err != nil {
				t.Fatal(err)
			}
		}
	}
}

func TestDesktopRendererOffline(t *testing.T) {
	if runtime.GOOS != "windows" || os.Getenv("PDF_TOOL_HTML_ENGINE") == "" {
		t.Skip("requires Windows browser")
	}
	var hits int32
	canary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { atomic.AddInt32(&hits, 1) }))
	defer canary.Close()
	files := map[string][]byte{
		"local.html":    []byte(`<meta charset=utf-8><p>本地报告</p><script>if(navigator.onLine) throw Error('expected offline renderer')</script>`),
		"external.html": []byte(`<img src="` + canary.URL + `/external.png">`),
	}
	got := htmlResults(t, htmlUpload(t, files, `{"waitMS":0}`))
	var report htmlReport
	if err := json.Unmarshal(got["转换结果.json"], &report); err != nil {
		t.Fatal(err)
	}
	if !bytes.HasPrefix(got["local.pdf"], []byte("%PDF-")) || len(report.Results) != 2 || atomic.LoadInt32(&hits) != 0 {
		t.Fatalf("offline conversion failed: %s; unexpected remote hits: %d", got["转换结果.json"], hits)
	}
	for _, item := range report.Results {
		if item.Name == "external.html" && (item.Error == "" || item.Output != "") {
			t.Fatal("external asset was accepted")
		}
	}
}
func TestHTMLBrowserZIPAndCancel(t *testing.T) {
	if os.Getenv("PDF_TOOL_HTML_ENGINE") == "" {
		t.Skip("real browser integration")
	}
	var input bytes.Buffer
	z := zip.NewWriter(&input)
	for name, data := range map[string]string{"pages/one.html": `<!doctype html><link rel="stylesheet" href="../style.css"><h1>ZIP STYLED</h1><script src="../app.js"></script>`, "style.css": `h1{color:#aa2222;background:#66ddbb}`, "app.js": `document.body.append('LOCAL SCRIPT')`} {
		f, _ := z.Create(name)
		f.Write([]byte(data))
	}
	z.Close()
	found := htmlResults(t, htmlUpload(t, map[string][]byte{"pages.zip": input.Bytes()}, `{"paper":"long","waitMS":0}`))
	if !bytes.HasPrefix(found["one.pdf"], []byte("%PDF-")) {
		t.Fatalf("%s", found["转换结果.json"])
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	dir := t.TempDir()
	err := renderHTMLPDF(ctx, htmlDocument{}, htmlOptions{Paper: "a4", Width: 1280}, dir, filepath.Join(dir, "cancel.pdf"))
	if err == nil {
		t.Fatal("cancel ignored")
	}
}
