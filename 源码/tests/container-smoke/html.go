package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

func htmlBody(files map[string][]byte, options string) ([]byte, string) {
	var buffer bytes.Buffer
	form := multipart.NewWriter(&buffer)
	form.WriteField("options", options)
	for name, data := range files {
		p, e := form.CreateFormFile("files", name)
		must(e == nil, "HTML form")
		p.Write(data)
	}
	form.Close()
	return buffer.Bytes(), form.FormDataContentType()
}
func htmlRequest(files map[string][]byte) map[string][]byte {
	payload, kind := htmlBody(files, `{"paper":"a4","width":1280,"waitMS":0}`)
	r, _ := http.NewRequest("POST", base+"/word-api/html", bytes.NewReader(payload))
	r.Header.Set("Content-Type", kind)
	r.Header.Set("X-PDF-Request", "1")
	response, e := client.Do(r)
	must(e == nil, fmt.Sprintf("HTML HTTP: %v", e))
	defer response.Body.Close()
	data, e := io.ReadAll(response.Body)
	must(e == nil, "HTML body")
	must(response.StatusCode == 200, fmt.Sprintf("HTML status %d: %s", response.StatusCode, data))
	archive, e := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	must(e == nil, "HTML response ZIP")
	result := map[string][]byte{}
	for _, file := range archive.File {
		reader, e := file.Open()
		must(e == nil, "HTML result open")
		body, e := io.ReadAll(reader)
		reader.Close()
		must(e == nil, "HTML result read")
		result[file.Name] = body
	}
	return result
}
func htmlClean() {
	for i := 0; i < 150; i++ {
		jobs, _ := filepath.Glob(filepath.Join(os.TempDir(), "pdf-tool-*", "html-*"))
		if len(jobs) == 0 {
			return
		}
		time.Sleep(100 * time.Millisecond)
	}
	panic("HTML retained files after response/cancel")
}
func htmlChecks() {
	results := htmlRequest(map[string][]byte{
		"中文.html":       []byte(`<!doctype html><meta charset="utf-8"><style>h1{background:#167caa;color:white}</style><h1>中文 HTML PDF</h1>`),
		"second.htm":    []byte(`<!doctype html><h1>SECOND</h1>`),
		"external.html": []byte(`<img src="https://example.com/not-permitted.png">`),
	})
	must(bytes.HasPrefix(results["中文.pdf"], []byte("%PDF-")) && bytes.HasPrefix(results["second.pdf"], []byte("%PDF-")), fmt.Sprintf("HTML conversion: %s", results["转换结果.json"]))
	var report struct {
		Results []struct{ Name, Output, Error string }
	}
	must(json.Unmarshal(results["转换结果.json"], &report) == nil && len(report.Results) == 3, "HTML manifest")
	for _, item := range report.Results {
		if item.Name == "external.html" {
			must(item.Error != "" && item.Output == "", "external resource silently ignored")
		}
	}
	htmlClean()
	for _, name := range []string{"html.zip", "html-rar4.rar", "html-rar5.rar", "html.7z"} {
		data, e := archiveFixtures.ReadFile("fixtures/" + name)
		must(e == nil, "HTML fixture")
		result := htmlRequest(map[string][]byte{name: data})
		must(bytes.HasPrefix(result["archive.pdf"], []byte("%PDF-")), fmt.Sprintf("%s: %s", name, result["转换结果.json"]))
		must(bytes.HasPrefix(result["extra.pdf"], []byte("%PDF-")), "multiple HTMLs inside archive: "+name)
		htmlClean()
	}
	payload, kind := htmlBody(map[string][]byte{"cancel.html": []byte(`<!doctype html><h1>CANCEL</h1>`)}, `{"paper":"a4","width":1280,"waitMS":10000}`)
	conn, e := net.DialTimeout("tcp", "127.0.0.1:8080", 5*time.Second)
	must(e == nil, "HTML cancel connection")
	fmt.Fprintf(conn, "POST /word-api/html HTTP/1.1\r\nHost: 127.0.0.1:8080\r\nX-PDF-Request: 1\r\nContent-Type: %s\r\nContent-Length: %d\r\n\r\n", kind, len(payload))
	conn.Write(payload)
	active := false
	for i := 0; i < 200; i++ {
		matches, _ := filepath.Glob(filepath.Join(os.TempDir(), "pdf-tool-*", "html-*", "render-*", "profile"))
		if len(matches) > 0 {
			active = true
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	must(active, "HTML cancel never reached browser")
	conn.Close()
	htmlClean()
	// Cancellation must release capacity, not leave this Pod unable to convert.
	result := htmlRequest(map[string][]byte{"retry.html": []byte("<h1>RETRY</h1>")})
	must(bytes.HasPrefix(result["retry.pdf"], []byte("%PDF-")), "HTML retry after cancel")
	htmlClean()
}
