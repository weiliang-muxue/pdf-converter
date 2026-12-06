package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/gorilla/websocket"
)

type cdpMessage struct {
	ID     int64           `json:"id"`
	Method string          `json:"method"`
	Params json.RawMessage `json:"params"`
	Result json.RawMessage `json:"result"`
	Error  *struct {
		Message string `json:"message"`
	} `json:"error"`
}
type htmlCDP struct {
	socket  *websocket.Conn
	mu      sync.Mutex
	write   sync.Mutex
	next    int64
	pending map[int64]chan cdpMessage
	done    chan struct{}
	onEvent func(cdpMessage)
}

func newHTMLCDP(address string, onEvent func(cdpMessage)) (*htmlCDP, error) {
	dialer := websocket.Dialer{HandshakeTimeout: 5 * time.Second, Proxy: nil}
	conn, _, err := dialer.Dial(address, nil)
	if err != nil {
		return nil, err
	}
	c := &htmlCDP{socket: conn, pending: map[int64]chan cdpMessage{}, done: make(chan struct{}), onEvent: onEvent}
	conn.SetReadLimit(100 << 20)
	go func() {
		defer close(c.done)
		for {
			var m cdpMessage
			if err := conn.ReadJSON(&m); err != nil {
				return
			}
			if m.ID != 0 {
				c.mu.Lock()
				ch := c.pending[m.ID]
				c.mu.Unlock()
				if ch != nil {
					select {
					case ch <- m:
					default:
					}
				}
			} else if c.onEvent != nil {
				c.onEvent(m)
			}
		}
	}()
	return c, nil
}
func (c *htmlCDP) call(ctx context.Context, method string, params interface{}, result interface{}) error {
	c.mu.Lock()
	c.next++
	id := c.next
	ch := make(chan cdpMessage, 1)
	c.pending[id] = ch
	c.mu.Unlock()
	defer func() { c.mu.Lock(); delete(c.pending, id); c.mu.Unlock() }()
	c.write.Lock()
	_ = c.socket.SetWriteDeadline(time.Now().Add(10 * time.Second))
	err := c.socket.WriteJSON(map[string]interface{}{"id": id, "method": method, "params": params})
	c.write.Unlock()
	if err != nil {
		return err
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-c.done:
		return errors.New("HTML 浏览器进程已退出")
	case m := <-ch:
		if m.Error != nil {
			return errors.New(m.Error.Message)
		}
		if result != nil {
			return json.Unmarshal(m.Result, result)
		}
		return nil
	}
}
func htmlEngine() string {
	if value := os.Getenv("PDF_TOOL_HTML_ENGINE"); value != "" {
		return value
	}
	if runtime.GOOS == "windows" {
		for _, base := range []string{os.Getenv("ProgramFiles(x86)"), os.Getenv("ProgramFiles"), os.Getenv("LOCALAPPDATA")} {
			if base == "" {
				continue
			}
			for _, browser := range []string{"Microsoft/Edge/Application/msedge.exe", "Google/Chrome/Application/chrome.exe"} {
				candidate := filepath.Join(base, filepath.FromSlash(browser))
				if st, err := os.Stat(candidate); err == nil && !st.IsDir() {
					return candidate
				}
			}
		}
	}
	return "/usr/lib/chromium/chromium-headless-shell"
}
func htmlEnginePresent() bool { f, e := os.Stat(htmlEngine()); return e == nil && !f.IsDir() }

type htmlAsset struct {
	File string
	Size int64
}
type htmlDocument struct {
	Name, Output string
	Assets       map[string]htmlAsset
}
type htmlOptions struct {
	Paper     string `json:"paper"`
	Width     int    `json:"width"`
	Landscape bool   `json:"landscape"`
	WaitMS    int    `json:"waitMS"`
	AutoWait  bool   `json:"autoWait"`
}

// Bytes submitted by a user are only exposed to a disposable virtual origin.
// Chromium has no direct network route: every request is fulfilled from the
// validated asset map or rejected; a closed proxy also covers browser traffic.
const htmlOrigin = "https://html-render.invalid"
const htmlCSP = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https://html-render.invalid data: blob:; style-src 'unsafe-inline' https://html-render.invalid data:; img-src https://html-render.invalid data: blob:; font-src https://html-render.invalid data:; connect-src https://html-render.invalid; media-src https://html-render.invalid data: blob:; frame-src 'none'; object-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'"

func htmlContentType(name string, data []byte) string {
	ext := strings.ToLower(path.Ext(name))
	if ext == ".html" || ext == ".htm" {
		if utf8.Valid(data) {
			return "text/html; charset=utf-8"
		}
		return "text/html"
	}
	types := map[string]string{".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf"}
	if t := types[ext]; t != "" {
		return t
	}
	if t := mime.TypeByExtension(ext); t != "" {
		return t
	}
	return "application/octet-stream"
}
func renderHTMLPDF(parent context.Context, doc htmlDocument, options htmlOptions, work, output string) error {

	pageInsetMM := 0
	if options.Paper == "a4" {
		pageInsetMM = 3
	}
	readable := options.Paper == "a4" && options.Width == 0
	options.Width = htmlViewportWidth(options)
	ctx, cancel := context.WithTimeout(parent, 45*time.Second)
	defer cancel()
	profile := filepath.Join(work, "profile")
	if err := os.MkdirAll(profile, 0700); err != nil {
		return err
	}
	args := []string{"--headless", "--no-sandbox", "--no-zygote", "--disable-dev-shm-usage", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check", "--disable-background-networking", "--disable-extensions", "--disable-sync", "--disable-breakpad", "--disable-crash-reporter", "--metrics-recording-only", "--no-pings", "--force-color-profile=srgb", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--disable-features=MediaRouter,OptimizationHints,Translate,AutofillServerCommunication", "--proxy-server=socks5://127.0.0.1:9", "--proxy-bypass-list=<-loopback>", "--host-resolver-rules=MAP * ~NOTFOUND", "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0", "--user-data-dir=" + profile, "about:blank"}
	if runtime.GOOS == "windows" {
		// Edge otherwise relaunches and exits its original process before CDP is ready.
		args = append([]string{"--edge-skip-compat-layer-relaunch", "--disable-component-extensions-with-background-pages"}, args...)
	}
	cmd := exec.CommandContext(ctx, htmlEngine(), args...)
	cmd.Dir = work
	cmd.Env = append(os.Environ(), "HOME="+work, "TMPDIR="+work, "TEMP="+work, "TMP="+work, "XDG_CACHE_HOME="+filepath.Join(work, "cache"), "XDG_CONFIG_HOME="+filepath.Join(work, "config"))
	configureCommand(cmd)
	cmd.Cancel = func() error {
		if cmd.Process != nil {
			killCommand(cmd)
		}
		return nil
	}
	cmd.WaitDelay = 2 * time.Second
	cmd.Stdout = io.Discard
	cmd.Stderr = io.Discard
	if err := cmd.Start(); err != nil {
		return errors.New("HTML 转换引擎无法启动")
	}
	finished := make(chan error, 1)
	go func() { finished <- cmd.Wait() }()
	var c *htmlCDP
	defer func() {
		if c != nil {
			closeCtx, stop := context.WithTimeout(context.Background(), 500*time.Millisecond)
			_ = c.call(closeCtx, "Browser.close", map[string]interface{}{}, nil)
			stop()
			c.socket.Close()
		}
		select {
		case <-finished:
		case <-time.After(time.Second):
			killCommand(cmd)
			<-finished
		}
	}()
	var port int
	for attempt := 0; attempt < 100; attempt++ {
		data, _ := os.ReadFile(filepath.Join(profile, "DevToolsActivePort"))
		parts := strings.Split(string(data), "\n")
		if len(parts) > 1 {
			port, _ = strconv.Atoi(parts[0])
			if port > 0 {
				break
			}
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case err := <-finished:
			finished <- err
			return errors.New("HTML 转换引擎启动失败")
		case <-time.After(100 * time.Millisecond):
		}
	}
	if port == 0 {
		return errors.New("HTML 转换引擎启动超时")
	}
	local := &http.Client{Timeout: 3 * time.Second, Transport: &http.Transport{Proxy: nil}, CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse }}
	defer local.CloseIdleConnections()
	req, _ := http.NewRequestWithContext(ctx, "GET", fmt.Sprintf("http://127.0.0.1:%d/json/list", port), nil)
	response, err := local.Do(req)
	if err != nil {
		return err
	}
	var tabs []struct {
		Type    string `json:"type"`
		Address string `json:"webSocketDebuggerUrl"`
	}
	err = json.NewDecoder(io.LimitReader(response.Body, 1<<20)).Decode(&tabs)
	response.Body.Close()
	if err != nil {
		return err
	}
	endpoint := ""
	for _, tab := range tabs {
		if tab.Type == "page" {
			endpoint = tab.Address
			break
		}
	}
	if endpoint == "" {
		return errors.New("无法创建 HTML 页面")
	}
	debugURL, err := url.Parse(endpoint)
	if err != nil || debugURL.Scheme != "ws" || debugURL.User != nil || debugURL.Host != fmt.Sprintf("127.0.0.1:%d", port) {
		return errors.New("HTML 引擎必须使用本机地址")
	}
	var mu sync.Mutex
	missing := map[string]bool{}
	requests := 0
	var scriptError bool
	events := make(chan cdpMessage, 128)
	c, err = newHTMLCDP(endpoint, func(m cdpMessage) {
		if m.Method == "Fetch.requestPaused" {
			select {
			case events <- m:
			default:
				cancel()
			}
		}
		if m.Method == "Runtime.exceptionThrown" {
			mu.Lock()
			scriptError = true
			mu.Unlock()
		}
	})
	if err != nil {
		return err
	}
	for i := 0; i < 8; i++ {
		go func() {
			for {
				select {
				case <-ctx.Done():
					return
				case m := <-events:
					var ev struct {
						RequestID string                       `json:"requestId"`
						Request   struct{ URL, Method string } `json:"request"`
					}
					if json.Unmarshal(m.Params, &ev) != nil {
						cancel()
						return
					}
					mu.Lock()
					requests++
					over := requests > 2000
					mu.Unlock()
					if over {
						cancel()
						return
					}
					u, e := url.Parse(ev.Request.URL)
					key := ""
					valid := e == nil && u.Scheme == "https" && u.Host == "html-render.invalid" && u.User == nil && ev.Request.Method == "GET"
					if valid {
						key = strings.TrimPrefix(u.Path, "/")
					}
					asset, exists := doc.Assets[key]
					if !valid || !exists {
						mu.Lock()
						if !strings.HasSuffix(key, "favicon.ico") {
							label := key
							if label == "" {
								label = "外部资源（请随 HTML 打包）"
							}
							missing[label] = true
						}
						mu.Unlock()
						_ = c.call(ctx, "Fetch.failRequest", map[string]interface{}{"requestId": ev.RequestID, "errorReason": "BlockedByClient"}, nil)
						continue
					}
					data, e := os.ReadFile(asset.File)
					if e != nil || int64(len(data)) != asset.Size {
						cancel()
						return
					}
					headers := []map[string]string{{"name": "Content-Type", "value": htmlContentType(key, data)}, {"name": "Access-Control-Allow-Origin", "value": "*"}, {"name": "Cache-Control", "value": "no-store"}, {"name": "Content-Security-Policy", "value": htmlCSP}}
					_ = c.call(ctx, "Fetch.fulfillRequest", map[string]interface{}{"requestId": ev.RequestID, "responseCode": 200, "responseHeaders": headers, "body": base64.StdEncoding.EncodeToString(data)}, nil)
				}
			}
		}()
	}
	call := func(method string, params interface{}, out interface{}) error {
		return c.call(ctx, method, params, out)
	}
	for _, method := range []string{"Page.enable", "Runtime.enable"} {
		if err = call(method, map[string]interface{}{}, nil); err != nil {
			return err
		}
	}
	if runtime.GOOS == "windows" {
		// Local package assets are fulfilled by Fetch below even with the browser offline.
		if err = call("Network.enable", map[string]interface{}{}, nil); err != nil {
			return err
		}
		if err = call("Network.emulateNetworkConditions", map[string]interface{}{"offline": true, "latency": 0, "downloadThroughput": 0, "uploadThroughput": 0}, nil); err != nil {
			return err
		}
	}
	if err = call("Page.addScriptToEvaluateOnNewDocument", map[string]interface{}{"source": `window.__pdfBlocked=[];addEventListener('securitypolicyviolation',function(e){if(e.blockedURI!=='inline'&&e.blockedURI!=='eval')window.__pdfBlocked.push(e.blockedURI);});`}, nil); err != nil {
		return err
	}
	if err = call("Fetch.enable", map[string]interface{}{"patterns": []map[string]string{{"urlPattern": "*", "requestStage": "Request"}}}, nil); err != nil {
		return err
	}
	_ = call("Browser.setDownloadBehavior", map[string]interface{}{"behavior": "deny"}, nil)
	setWidth := func(width int) error {
		return call("Emulation.setDeviceMetricsOverride", map[string]interface{}{"width": width, "height": 900, "screenWidth": width, "screenHeight": 900, "deviceScaleFactor": 1, "mobile": false}, nil)
	}
	if err = setWidth(options.Width); err != nil {
		return err
	}
	if err = call("Emulation.setEmulatedMedia", map[string]interface{}{"media": "screen"}, nil); err != nil {
		return err
	}
	target := htmlOrigin + "/" + (&url.URL{Path: doc.Name}).EscapedPath()
	var nav struct {
		ErrorText string `json:"errorText"`
	}
	if err = call("Page.navigate", map[string]interface{}{"url": target}, &nav); err != nil {
		return err
	}
	if nav.ErrorText != "" {
		return errors.New("HTML 页面无法加载")
	}
	evaluate := func(expression string, result interface{}) error {
		var response struct {
			Result struct {
				Value json.RawMessage `json:"value"`
			} `json:"result"`
			Exception json.RawMessage `json:"exceptionDetails"`
		}
		if e := call("Runtime.evaluate", map[string]interface{}{"expression": expression, "awaitPromise": true, "returnByValue": true}, &response); e != nil {
			return e
		}
		if len(response.Exception) > 0 {
			return errors.New("HTML 页面脚本执行失败")
		}
		if result != nil {
			return json.Unmarshal(response.Result.Value, result)
		}
		return nil
	}
	ready := false
	for i := 0; i < 150; i++ {
		if err = evaluate(`document.readyState==='complete'`, &ready); err != nil {
			return err
		}
		if ready {
			break
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(100 * time.Millisecond):
		}
	}
	if !ready {
		return errors.New("HTML 页面加载超时")
	}
	expr := `(async function(){document.querySelectorAll('img').forEach(function(i){i.loading='eager';});await Promise.race([Promise.all([document.fonts.ready,...Array.from(document.images).map(i=>i.complete?Promise.resolve():new Promise(r=>{i.addEventListener('load',r,{once:true});i.addEventListener('error',r,{once:true});}))]),new Promise((_,reject)=>setTimeout(()=>reject(Error('资源加载超时')),10000))]);await new Promise(r=>setTimeout(r,` + strconv.Itoa(options.WaitMS) + `));return true;})()`
	if err = evaluate(expr, nil); err != nil {
		return err
	}
	if err = evaluate(htmlPrintScript+`({prepare:true,long:`+strconv.FormatBool(options.Paper == "long")+`,readable:`+strconv.FormatBool(readable)+`,autoWait:`+strconv.FormatBool(options.AutoWait)+`,pageInsetMM:`+strconv.Itoa(pageInsetMM)+`})`, nil); err != nil {
		return err
	}
	var metrics struct {
		Width, Height      int
		BadImages, Blocked int
	}
	measure := func() error {
		return evaluate(`({Width:Math.ceil(Math.max(document.documentElement.scrollWidth,document.body?document.body.scrollWidth:0)),Height:Math.ceil(Math.max(document.documentElement.scrollHeight,document.body?document.body.scrollHeight:0)),BadImages:Array.from(document.images).filter(i=>i.getAttribute('src')&&!i.naturalWidth).length,Blocked:(window.__pdfBlocked||[]).length})`, &metrics)
	}
	if err = measure(); err != nil {
		return err
	}
	width := options.Width
	if metrics.Width > width+2 {
		width = metrics.Width
		if width > 2400 {
			return errors.New("页面宽度超过 2400 像素，请先调整 HTML 布局")
		}
		if err = setWidth(width); err != nil {
			return err
		}
		// Responsive charts and fonts may settle asynchronously after a resize.
		if err = evaluate(`(async()=>{await document.fonts.ready;await new Promise(r=>setTimeout(r,250));await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return true})()`, nil); err != nil {
			return err
		}
		if err = measure(); err != nil {
			return err
		}
	}
	mu.Lock()
	hasMissing := len(missing) > 0
	badScript := scriptError
	firstMissing := ""
	for n := range missing {
		firstMissing = n
		break
	}
	mu.Unlock()
	if hasMissing {
		return fmt.Errorf("缺少页面资源：%s；请将 CSS、图片、字体等与 HTML 一起打包", firstMissing)
	}
	if metrics.Blocked > 0 {
		return errors.New("页面引用了外部或不支持的资源；请将 CSS、图片、字体和脚本随 HTML 一起打包")
	}
	if metrics.BadImages > 0 {
		return errors.New("页面包含无法加载的图片，请补齐图片资源")
	}
	if badScript {
		return errors.New("HTML 页面脚本出错，请先确认网页能正常打开")
	}
	if metrics.Height > 200000 {
		return errors.New("页面过长，请拆分 HTML 后转换")
	}
	paperWidth, paperHeight := 210.0/25.4, 297.0/25.4
	if options.Landscape {
		paperWidth, paperHeight = paperHeight, paperWidth
	}
	scale := paperWidth * 96 / float64(width)
	if options.Paper == "a4" {
		maxHeight := (paperHeight - 2*float64(pageInsetMM)/25.4) * 96 / scale
		expression := htmlPrintScript + `({pageHeight:` + strconv.FormatFloat(maxHeight, 'f', 2, 64) + `})`
		if err = evaluate(expression, nil); err != nil {
			return err
		}
	}
	if options.Paper == "long" {
		if metrics.Height > 18000 {
			return errors.New("网页长页最多 18000 像素，请改用 A4 分页")
		}
		paperWidth = float64(width) / 96
		paperHeight = float64(metrics.Height) / 96
		scale = 1
	}
	var printed struct {
		Stream string `json:"stream"`
	}
	pageInset := float64(pageInsetMM) / 25.4
	if err = call("Page.printToPDF", map[string]interface{}{"printBackground": true, "displayHeaderFooter": false, "paperWidth": paperWidth, "paperHeight": paperHeight, "scale": scale, "marginTop": pageInset, "marginBottom": pageInset, "marginLeft": 0, "marginRight": 0, "preferCSSPageSize": false, "transferMode": "ReturnAsStream"}, &printed); err != nil {
		return err
	}
	if printed.Stream == "" {
		return errors.New("浏览器未生成 PDF")
	}
	defer call("IO.close", map[string]string{"handle": printed.Stream}, nil)
	out, err := os.Create(output)
	if err != nil {
		return err
	}
	defer out.Close()
	var size int64
	for {
		var chunk struct {
			Data   string `json:"data"`
			Base64 bool   `json:"base64Encoded"`
			EOF    bool   `json:"eof"`
		}
		if err = call("IO.read", map[string]interface{}{"handle": printed.Stream, "size": 1 << 20}, &chunk); err != nil {
			return err
		}
		data := []byte(chunk.Data)
		if chunk.Base64 {
			data, err = base64.StdEncoding.DecodeString(chunk.Data)
			if err != nil {
				return err
			}
		}
		size += int64(len(data))
		if size > 50<<20 {
			return errors.New("生成的 PDF 超过 50 MB，请减少页面或图片")
		}
		if _, err = out.Write(data); err != nil {
			return err
		}
		if chunk.EOF {
			break
		}
	}
	if size < 100 {
		return errors.New("生成的 PDF 内容为空")
	}
	return out.Close()
}
