(function () {
  'use strict';
  var core = window.PDFWeb, mode = 'zip', groups = { zip: [], images: [], word: [], pdf: [], html: [] }, names = { zip: '图片合并', images: '图片合并', word: '', pdf: 'PDF合并', html: '' };
  var zipLabel = '', busy = false, signal = { cancelled: false }, xhr = null, resultURL = null, wordReady = false, htmlReady = false, htmlURLs = [], directDownload = false, serviceChecking = false, dragIndex = -1;
  function el(id) { return document.getElementById(id); }
  function text(id, value) { el(id).textContent = value; }
  function show(id, value) { el(id).hidden = !value; }
  function sizeText(value) { return value < 1048576 ? (value / 1024).toFixed(1) + ' KB' : (value / 1048576).toFixed(1) + ' MB'; }
  function total(items) { return items.reduce(function (sum, item) { return sum + item.file.size; }, 0); }
  function message(value, info) { text('message', value); el('message').className = 'message' + (info ? ' info' : ''); show('message', !!value); }
  function invalidate() { htmlURLs.forEach(function (url) { URL.revokeObjectURL(url); }); htmlURLs = []; el('htmlResultList').textContent = ''; el('htmlDownloadAll').removeAttribute('href'); show('htmlResults', false); if (resultURL) URL.revokeObjectURL(resultURL); resultURL = null; el('downloadBtn').removeAttribute('href'); show('resultBox', false); message(''); }
  function apiPath(name) { return 'word-api/' + name; }
  var desktop = null, pendingHTML = false;
  var pageSocket = null, reconnect = 0, pageHidden = false;
  function watchLocalPage() {
    if (!desktop || pageHidden || pageSocket || reconnect) return;
    pageSocket = new WebSocket('ws://' + location.host + '/desktop/page');
    pageSocket.onclose = function () {
      pageSocket = null;
      if (!pageHidden) reconnect = setTimeout(function () { reconnect = 0; watchLocalPage(); }, 700);
    };
  }
  window.addEventListener('pagehide', function () {
    pageHidden = true;
    clearTimeout(reconnect); reconnect = 0;
    if (pageSocket) { pageSocket.onclose = null; pageSocket.close(); pageSocket = null; }
  });
  window.addEventListener('pageshow', function () { pageHidden = false; watchLocalPage(); });
  function startSelectedHTML() {
    if (mode === 'html' && pendingHTML && htmlReady && !busy && groups.html.length) {
      pendingHTML = false;
      convert();
    }
  }
  function printPDF(url) {
    var old = document.getElementById('pdfPrintFrame'); if (old) old.remove();
    var frame = document.createElement('iframe'); frame.id = 'pdfPrintFrame'; frame.title = 'PDF 打印';
    frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;height:600px;border:0';
    frame.onload = function () { try { frame.contentWindow.focus(); frame.contentWindow.print(); } catch (_) { message('未能打开打印对话框，请下载 PDF 后打印。'); } };
    frame.src = url; document.body.appendChild(frame);
  }
  function api(method, name, data, callback, isConvert, binary) {
    var request = new XMLHttpRequest(); request.open(method, apiPath(name), true); request.timeout = isConvert ? 360000 : 8000;
    if (method === 'POST') request.setRequestHeader('X-PDF-Request', '1');
    if (binary) request.responseType = 'blob';
    request.onload = function () {
      if (binary) {
        if (request.status >= 200 && request.status < 300 && (binary === 'zip' ? /^application\/zip\b/i : /^application\/pdf\b/i).test(request.getResponseHeader('Content-Type') || '')) {
          callback(null, request.response); return;
        }
        var reader = new FileReader();
        reader.onload = function () { var error; try { error = JSON.parse(reader.result).error; } catch (_) {} callback(new Error(error || '文件处理失败，请稍后重试')); };
        reader.onerror = function () { callback(new Error('无法读取转换结果')); };
        reader.readAsText(request.response); return;
      }
      var result; try { result = JSON.parse(request.responseText); } catch (_) { result = null; }
      if (request.status >= 200 && request.status < 300 && result) callback(null, result);
      else callback(new Error(result && result.error ? result.error : 'Word 转换服务未连接，请联系管理员启用服务。图片功能可独立使用。'));
    };
    request.onerror = function () { callback(new Error('无法连接，请稍后重试')); };
    request.ontimeout = function () { callback(new Error(isConvert ? '文件处理超时，请减少文件大小后重试' : 'Word 服务检查超时')); };
    request.onabort = function () { callback(new Error('已取消')); };
    if (isConvert) {
      request.upload.onprogress = function (event) { if (event.lengthComputable) { el('progress').value = event.loaded / event.total * 75; text('progressText', (desktop && mode === 'html' ? '正在读取本机文件 ' : '正在上传文件 ') + Math.round(event.loaded / event.total * 100) + '%'); } };
      request.upload.onload = function () { el('progress').removeAttribute('value'); text('progressText', desktop && mode === 'html' ? '正在本机生成 PDF…' : '文件已上传，正在处理，请稍候…'); };
    }
    request.send(data || null); return request;
  }
  function checkService() {
    if (serviceChecking) return;
    serviceChecking = true; wordReady = false; htmlReady = false; text('wordServiceLabel', '正在检查 Word 转换服务…'); text('wordServiceHint', '支持 DOC、DOCX，转换完成后下载 PDF。'); update();
    if (location.protocol === 'file:') { desktop = false; serviceChecking = false; text('wordServiceLabel', '当前为本地 HTML 文件'); text('wordServiceHint', '图片功能可以直接使用；Word 请通过部署好的内网网页访问。'); update(); return; }
    api('GET', 'status', null, function (error, data) {
      serviceChecking = false; wordReady = !error && !!data.wordReady; directDownload = !error && !!data.directDownload; htmlReady = !error && !!data.htmlReady;
      if (!error) { desktop = !!data.desktop; if (desktop) watchLocalPage(); }
      text('wordServiceLabel', wordReady ? '' : 'Word 转换服务尚未就绪');
      text('wordServiceHint', wordReady ? '' : '转换暂不可用，请稍后重新检查。');
      if (!error && data.initializing && (!htmlReady || !wordReady)) { setTimeout(checkService, 1500); }
      el('wordNotice').className = 'notice' + (wordReady ? ' ready' : ''); update(); startSelectedHTML();
    });
  }
  function update() {
    var list = groups[mode], isWord = mode === 'word';
    text('count', String(list.length)); show('empty', !list.length); show('settings', !isWord && mode !== 'html'); show('htmlSettings', false); show('htmlNotice', mode === 'html' && !htmlReady && !serviceChecking); show('wordNotice', isWord && !wordReady && !serviceChecking);
    show('convertBtn', mode !== 'html');
    const bottom = el('convertBtn').closest('.bottom');
    if (bottom) bottom.hidden = mode === 'html';
    show('formatNote', mode !== 'html');
    if (mode === 'html') {
      text('stepTitle', '选择 HTML 文件');
      text('stepHint', '选择或拖入文件后自动生成 PDF。');
      text('listTitleText', '已选择的文件');
      text('listHint', '选择下一批文件即可再次转换。');
    }
    Array.prototype.forEach.call(document.querySelectorAll('.image-setting'), function (field) { field.hidden = mode === 'pdf'; });
    show('archiveInfo', mode === 'zip' && !!zipLabel); text('archiveInfo', zipLabel);
    el('clearBtn').disabled = busy || !list.length; el('sortBtn').disabled = busy || list.length < 2; show('sortBtn', !isWord && mode !== 'html');
    el('chooseBtn').disabled = busy; el('convertBtn').disabled = busy || !list.length || (isWord && !wordReady) || (mode === 'html' && !htmlReady);
    ['zipTab','imagesTab','wordTab','pdfTab','htmlTab','htmlPaper','htmlOrientation','htmlLayout','htmlWidth','htmlWait','paper','margin','outputName'].forEach(function (id) { el(id).disabled = busy; });
    el('htmlWidth').disabled = busy || (el('htmlLayout').value === 'readable' && el('htmlPaper').value === 'a4'); el('htmlLayout').disabled = busy || el('htmlPaper').value === 'long';
    el('orientation').disabled = busy || el('paper').value === 'original'; el('retryService').disabled = busy || serviceChecking; el('retryHTMLService').disabled = busy || serviceChecking; el('htmlOrientation').disabled = busy || el('htmlPaper').value === 'long';
    text('summary', list.length ? (isWord ? '已选择 1 个 Word 文档' : mode === 'html' ? list.length + ' 个待处理文件' : mode === 'pdf' ? list.length + ' 个 PDF · 共 ' + list.reduce(function (n, item) { return n + item.pages; }, 0) + ' 页' : '已排列 ' + list.length + ' 页') + ' · ' + sizeText(total(list)) : '等待添加文件');
    text('summaryHint', mode === 'html' ? '每个 HTML 生成同名 PDF' : isWord ? '确认文档后生成 PDF' : '按列表顺序生成 PDF');
    document.body.className = busy ? 'busy' : '';
  }
  function revokeItems(items) { items.forEach(function (item) { if (item.preview) URL.revokeObjectURL(item.preview); }); }
  function moveItem(from, to) {
    if (busy || from === to || from < 0 || to < 0 || from >= groups[mode].length || to >= groups[mode].length) return;
    var item = groups[mode].splice(from, 1)[0]; groups[mode].splice(to, 0, item); invalidate(); render();
  }
  function render() {
    var list = el('fileList'); list.textContent = '';
    groups[mode].forEach(function (item, index) {
      var sortable = mode !== 'word' && mode !== 'html';
      var row = document.createElement('li'); row.className = 'file-row'; row.draggable = !busy && sortable;
      if (sortable) {
        var grip = document.createElement('span'); grip.className = 'grip'; grip.textContent = '⠿'; grip.setAttribute('aria-hidden', 'true'); row.appendChild(grip);
        var position = document.createElement('div'); position.className = 'page-index';
        var input = document.createElement('input'); input.type = 'number'; input.min = '1'; input.max = String(groups[mode].length); input.value = String(index + 1); input.disabled = busy;
        input.setAttribute('aria-label', '将 ' + item.name + ((mode === 'pdf' || mode === 'html') ? ' 移到文件序号' : ' 移到页码'));
        input.onchange = function () { var page = Math.floor(Number(input.value)); if (page >= 1 && page <= groups[mode].length) moveItem(index, page - 1); else input.value = String(index + 1); };
        var caption = document.createElement('small'); caption.textContent = (mode === 'pdf' || mode === 'html') ? '序号' : '页'; position.appendChild(input); position.appendChild(caption); row.appendChild(position);
      }
      var preview;
      if (mode !== 'word' && mode !== 'pdf' && mode !== 'html') { if (!item.preview) item.preview = URL.createObjectURL(item.file); preview = document.createElement('img'); preview.src = item.preview; preview.alt = ''; preview.className = 'thumb'; preview.loading = 'lazy'; preview.draggable = false;
        preview.onerror = function () { var fallback = document.createElement('span'); fallback.className = 'thumb doc-thumb'; fallback.textContent = '图片'; if (preview.parentNode) preview.parentNode.replaceChild(fallback, preview); };
      } else { preview = document.createElement('span'); preview.className = 'thumb doc-thumb'; preview.textContent = mode === 'html' ? (/\.(zip|rar|7z)$/i.test(item.name) ? 'ZIP' : 'HTML') : mode === 'pdf' ? 'PDF' : 'W'; }
      row.appendChild(preview);
      var details = document.createElement('div'); details.className = 'file-details'; var name = document.createElement('span'); name.className = 'file-name'; name.textContent = item.name; name.title = item.name;
      var size = document.createElement('span'); size.className = 'file-size'; size.textContent = sizeText(item.file.size) + (mode === 'pdf' ? ' · ' + item.pages + ' 页' : ''); details.appendChild(name); details.appendChild(size); row.appendChild(details);
      var actions = document.createElement('div'); actions.className = 'row-actions';
      function button(label, title, disabled, action, className) { var b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.title = title; b.setAttribute('aria-label', title + '：' + item.name); b.disabled = busy || disabled; b.onclick = action; b.className = className || ''; actions.appendChild(b); }
      if (sortable) { button('↑', '上移', index === 0, function () { moveItem(index, index - 1); }); button('↓', '下移', index === groups[mode].length - 1, function () { moveItem(index, index + 1); }); }
      if (mode !== 'html') button('移除', '移除', false, function () { revokeItems([item]); groups[mode].splice(index, 1); invalidate(); render(); }, 'remove');
      row.appendChild(actions);
      row.ondragstart = function (event) { if (busy || mode === 'word' || event.target.tagName === 'INPUT') { event.preventDefault(); return; } dragIndex = index; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', String(index)); row.classList.add('dragging'); };
      row.ondragover = function (event) { if (dragIndex < 0 || busy) return; event.preventDefault(); event.dataTransfer.dropEffect = 'move'; row.classList.add('drag-target'); };
      row.ondragleave = function () { row.classList.remove('drag-target'); };
      row.ondragend = function () { dragIndex = -1; row.classList.remove('dragging'); row.classList.remove('drag-target'); };
      row.ondrop = function (event) { if (dragIndex < 0 || busy) return; event.preventDefault(); var from = dragIndex; dragIndex = -1; moveItem(from, index); };
      list.appendChild(row);
    }); update();
  }
  function setBusy(value, label) { busy = value; show('progressBox', value); if (value) { text('progressText', label); el('progress').value = 0; } render(); }
  async function receiveFiles(files) {
    if (busy || !files || !files.length) return;
    if (mode === 'html') {
      var incoming = Array.prototype.map.call(files, function (file) { return { name: file.name, file: file }; });
      var all = incoming, seen = {};
      if (all.length > 50 || total(all) > core.maxTotal) { message('一次最多选择 50 个文件，总计不超过 200 MB'); return; }
      for (var i = 0; i < all.length; i++) {
        var item = all[i], zipFile = /\.(zip|rar|7z)$/i.test(item.name);
        if (!/\.(html?|zip|rar|7z)$/i.test(item.name) || !item.file.size || item.file.size > (zipFile ? core.maxTotal : core.maxFile)) { message('请选择非空 HTML / HTM（单个 50 MB）或资源压缩包（200 MB）'); return; }
        var key = '$' + (zipFile ? item.name : item.name.replace(/\.html?$/i, '.pdf')).toLowerCase();
        if (seen[key]) { message('有重复文件或同名 PDF，请先修改 HTML 文件名'); return; } seen[key] = true;
      }
      groups.html = all; pendingHTML = true; invalidate(); render(); startSelectedHTML(); return;
    }
    if (mode === 'zip') {
      if (files.length !== 1 || !/\.(zip|rar|7z)$/i.test(files[0].name)) { message('请选择一个 ZIP、RAR 或 7Z 压缩包。'); return; }
      if (files[0].size > core.maxTotal) { message('压缩包不能超过 200 MB'); return; }
      var file = files[0]; signal = { cancelled: false }; invalidate(); setBusy(true, '正在读取图片目录…');
      try {
        var archive = file;
        if (!/\.zip$/i.test(file.name)) {
          if (location.protocol === 'file:') throw new Error('请通过网页地址打开工具后导入 RAR 或 7Z。');
          var upload = new FormData(); upload.append('files', file, file.name);
          archive = await new Promise(function (resolve, reject) { xhr = api('POST', 'archive', upload, function (error, value) { xhr = null; if (error) reject(error); else resolve(value); }, true, 'zip'); });
        }
        var imported = await core.importZip(archive, signal, function (done, total) { el('progress').value = done / total * 100; text('progressText', '正在解压图片 ' + done + ' / ' + total); });
        if (signal.cancelled) throw new Error('已取消');
        revokeItems(groups.zip); groups.zip = imported.items; names.zip = file.name.replace(/\.(zip|rar|7z)$/i, ''); el('outputName').value = names.zip;
        zipLabel = file.name + ' · 已按数字名称排列 ' + imported.items.length + ' 张图片' + (imported.ignored ? ' · 忽略 ' + imported.ignored + ' 个非图片文件' : '');
      } catch (error) { message(error.message); }
      finally { setBusy(false); }
      return;
    }
    if (mode === 'word') {
      if (files.length !== 1 || !/\.docx?$/i.test(files[0].name)) { message('请选择一个 .doc 或 .docx 文档'); return; }
      if (!files[0].size || files[0].size > core.maxFile) { message('Word 文件必须大于 0 且不超过 50 MB'); return; }
      groups.word = [{ name: files[0].name, file: files[0] }]; invalidate(); render(); return;
    }
    if (mode === 'pdf') {
      var pending = Array.prototype.map.call(files, function (file) { return { name: file.name, file: file }; });
      var combined = groups.pdf.concat(pending);
      if (combined.length > 200 || total(combined) > core.maxTotal) { message('最多 200 个 PDF，总计不能超过 200 MB'); return; }
      if (pending.some(function (item) { return !/\.pdf$/i.test(item.name) || !item.file.size || item.file.size > core.maxFile; })) { message('请选择非空的 PDF，单个文件不能超过 50 MB'); return; }
      if (pending.some(function (item, index) { return combined.slice(0, groups.pdf.length + index).some(function (old) { return old.name === item.name && old.file.size === item.file.size && old.file.lastModified === item.file.lastModified; }); })) { message('选择了重复的 PDF，请移除重复文件后重试'); return; }
      signal = { cancelled: false }; message(''); setBusy(true, '正在读取 PDF 页数…');
      try {
        var inspected = await window.PDFMerge.inspect(pending, signal, function (done, count) { el('progress').value = done / count * 100; text('progressText', '正在读取 PDF：' + done + ' / ' + count); });
        if (signal.cancelled) throw new Error('已取消');
        var pages = groups.pdf.reduce(function (n, item) { return n + item.pages; }, 0);
        pending.forEach(function (item, index) { item.pages = inspected.counts[index]; pages += item.pages; });
        if (pages > 1000) throw new Error('合并后最多支持 1000 页，请分批处理');
        groups.pdf = combined; invalidate();
      } catch (error) { message(signal.cancelled ? '已取消添加，原文件列表已保留。' : error.message, signal.cancelled); }
      finally { setBusy(false); }
      return;
    }
    var errors = [], list = groups.images, sum = total(list), added = 0;
    Array.prototype.forEach.call(files, function (file) {
      if (!core.imagePattern.test(file.name)) { errors.push(file.name + '：图片格式不支持'); return; }
      if (!file.size || file.size > core.maxFile) { errors.push(file.name + '：文件为空或超过 50 MB'); return; }
      if (list.length >= core.maxCount || sum + file.size > core.maxTotal) { errors.push('本批次最多 200 张、总计 200 MB'); return; }
      if (list.some(function (item) { return item.name === file.name && item.file.size === file.size && item.file.lastModified === file.lastModified; })) { errors.push(file.name + '：已在列表中'); return; }
      list.push({ name: file.name, file: file }); sum += file.size; added++;
    });
    if (added) invalidate(); render(); if (errors.length) message(errors.slice(0, 3).join('；') + (errors.length > 3 ? '…' : ''));
  }
  function setMode(value) {
    if (busy) return; pendingHTML = false; names[mode] = el('outputName').value; mode = value; invalidate();
    ['zip','images','word','pdf','html'].forEach(function (name) { el(name + 'Tab').className = 'tab' + (name === mode ? ' active' : ''); el(name + 'Tab').setAttribute('aria-pressed', String(name === mode)); });
    var zip = mode === 'zip', word = mode === 'word', pdf = mode === 'pdf';
    text('listTitleText', word ? '确认待转换文档' : pdf ? '确认 PDF 文件顺序' : '确认 PDF 页面顺序');
    text('stepTitle', zip ? '导入一个压缩包' : word ? '选择一个 Word 文档' : pdf ? '添加需要合并的 PDF' : '添加需要合并的图片');
    text('stepHint', zip ? '图片以 1、2、3… 命名，解压后按数字大小自动排序。' : word ? '支持 DOC、DOCX，生成一份便于阅读和分享的 PDF。' : pdf ? '可多次添加 PDF，按文件顺序合并，保留每份文件内部的页面顺序。' : '可多次添加图片，按照你希望的阅读顺序排列。');
    text('dropTitle', zip ? '将压缩包拖放到这里' : word ? '将 Word 文档拖放到这里' : pdf ? '将多个 PDF 拖放到这里' : '将多张图片拖放到这里');
    text('dropHint', zip ? '支持文件夹内的图片，自动忽略非图片文件' : word ? '一次选择一个文档，尽量保留文字、表格和图片版式' : pdf ? '保留原页面尺寸、方向与文字内容' : '支持 JPG、PNG、WebP、BMP、GIF，可一次选择多张');
    text('chooseBtn', zip ? '选择压缩包' : word ? '选择 Word 文档' : pdf ? '选择 PDF 文件' : '选择图片');
    text('limits', zip ? 'ZIP / RAR / 7Z · 最大 200 MB · 最多 200 张图片' : word ? 'DOC / DOCX · 单个文件最大 50 MB' : pdf ? '单个最大 50 MB · 最多 200 个 / 200 MB / 1000 页' : '单张最大 50 MB / 2000 万像素 · 最多 200 张 / 200 MB');
    text('listHint', word ? '确认文档后点击生成，完成后下载对应 PDF。' : pdf ? '从上到下依次拼接整份 PDF，可拖动、上下移动或直接改文件序号。' : '从上到下依次为第 1、2、3… 页，可拖动、上下移动或直接改页码。');
    text('formatNote', word ? '不支持密码保护文档；复杂排版及缺失字体可能影响转换结果。' : pdf ? '不支持加密 PDF；可填写表单、数字签名请先打印为普通 PDF。合并不保留原书签和附件。' : '一张图片一页，保持比例；透明背景转为白色；GIF 仅导出一帧，最长边超过 4000 像素会适当缩小。');
    el('fileInput').accept = zip ? '.zip,.rar,.7z' : word ? '.doc,.docx' : pdf ? '.pdf' : '.jpg,.jpeg,.png,.webp,.bmp,.gif'; el('fileInput').multiple = mode === 'images' || pdf; el('fileInput').value = '';
    if (mode === 'html') {
      text('stepTitle', '选择多个 HTML 文件'); text('stepHint', '每个 HTML 分别转换为同名 PDF，可一次处理整批文件。');
      text('dropTitle', '将多个 HTML 或资源压缩包 拖放到这里'); text('dropHint', '引用了本地 CSS、图片、字体时，请保持相对路径一起打包为 ZIP、RAR 或 7Z');
      text('chooseBtn', '选择 HTML / 压缩包'); text('limits', 'HTML / HTM · 单个 50 MB · 最多 50 个页面 / 200 MB');
      text('listTitleText', '确认批量转换文件'); text('listHint', '逐份转换，名称保持不变；压缩包内的每个 HTML 也分别生成 PDF。');
      text('formatNote', '默认 A4 分页并保留网页样式；长页最多 18000 像素。网页所需资源和字体请内嵌或随压缩包提供，不支持需登录的网页、外部资源及 iframe。');
      el('fileInput').accept = '.html,.htm,.zip,.rar,.7z'; el('fileInput').multiple = true;
    }
    text('convertBtn', mode === 'html' ? '批量生成 PDF →' : '生成 PDF →');
    el('outputName').value = names[mode] || '图片合并'; render(); if (word || mode === 'html' || desktop === null) checkService();
  }
  function outputName() { var name = el('outputName').value.trim().replace(/\.pdf$/i, '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_'); return (name || (mode === 'pdf' ? 'PDF合并' : '图片合并')) + '.pdf'; }
  function result(name, href, remote) { text('resultName', name); el('downloadBtn').href = href; el('downloadBtn').download = name; text('resultHint', remote ? '请在 60 分钟内下载，服务器会自动清理过期文件。' : 'PDF 已保存在当前页面，请及时下载；刷新页面后需重新生成。'); show('resultBox', true); el('downloadBtn').focus(); }
  async function convertHTMLBatch() {
    var data = new FormData(); data.append('options', JSON.stringify({ paper: 'a4', autoWait: true }));
    groups.html.forEach(function (item) { data.append('files', item.file, item.name); });
    var blob = await new Promise(function (resolve, reject) { xhr = api('POST', 'html', data, function (error, value) { xhr = null; if (error) reject(error); else resolve(value); }, true, 'zip'); });
    if (signal.cancelled) throw new Error('已取消');
    var zip = await JSZip.loadAsync(blob), manifest = zip.file('转换结果.json');
    if (!manifest) throw new Error('转换结果缺少清单，请重试');
    var report = JSON.parse(await manifest.async('string'));
    if (!Array.isArray(report.results) || !report.results.length || report.results.length > 50) throw new Error('转换清单无效');
    var successes = 0, rows = document.createDocumentFragment();
    for (var i = 0; i < report.results.length; i++) {
      if (signal.cancelled) throw new Error('已取消');
      var item = report.results[i], row = document.createElement('li'), detail = document.createElement('div'), title = document.createElement('strong'), status = document.createElement('small');
      title.textContent = item.name; detail.appendChild(title); detail.appendChild(status); row.appendChild(detail);
      if (item.output && !item.error) {
        var pdf = zip.file(item.output); if (!pdf) throw new Error('未找到对应 PDF，请重试');
        var bytes = await pdf.async('uint8array'); if (bytes.length > core.maxFile || String.fromCharCode.apply(null, bytes.subarray(0, 5)) !== '%PDF-') throw new Error('PDF 内容无效');
        var url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })); htmlURLs.push(url);
        var link = document.createElement('a'); link.href = url; link.download = item.output; link.className = 'text-button'; link.textContent = '下载 PDF'; link.setAttribute('aria-label', '下载 ' + item.output); row.appendChild(link);
        var print = document.createElement('button'); print.type = 'button'; print.className = 'text-button'; print.textContent = '打印'; print.setAttribute('aria-label', '打印 ' + item.output); print.onclick = (function (pdfURL) { return function () { printPDF(pdfURL); }; })(url); row.appendChild(print);
        status.textContent = item.output + ' · ' + sizeText(bytes.length); successes++;
      } else { row.className = 'batch-error'; status.textContent = item.error || '转换失败'; }
      rows.appendChild(row);
    }
    if (signal.cancelled) throw new Error('已取消');
    el('htmlResultList').appendChild(rows); text('htmlResultSummary', '已生成 ' + successes + ' / ' + report.results.length + ' 个 PDF');
    show('htmlDownloadAll', successes > 1);
    if (successes) { var allURL = URL.createObjectURL(blob); htmlURLs.push(allURL); el('htmlDownloadAll').href = allURL; el('htmlDownloadAll').download = 'HTML转换结果.zip'; }
    show('htmlResults', true);
    if (successes) el('htmlResultList').querySelector('a[download]').focus();
    if (successes < report.results.length) message('部分文件未转换，请查看下方原因。成功的 PDF 可以照常下载。', true);
  }
  async function convert() {
    if (busy || !groups[mode].length || (mode === 'word' && !wordReady) || (mode === 'html' && !htmlReady)) return;
    invalidate(); signal = { cancelled: false }; setBusy(true, '准备生成 PDF…');
    try {
      if (mode === 'html') { await convertHTMLBatch(); } else if (mode === 'word') {
        var data = new FormData(); data.append('kind', 'word'); data.append('files', groups.word[0].file, groups.word[0].name);
        var metadata = await new Promise(function (resolve, reject) { xhr = api('POST', directDownload ? 'render' : 'convert', data, function (error, value) { xhr = null; if (error) reject(error); else resolve(value); }, true, directDownload); });
        if (signal.cancelled) throw new Error('已取消');
        if (directDownload) {
          resultURL = URL.createObjectURL(metadata);
          result(groups.word[0].name.replace(/\.docx?$/i, '.pdf'), resultURL, false);
        } else result(metadata.name, apiPath('download') + '?id=' + encodeURIComponent(metadata.id), true);
      } else if (mode === 'pdf') {
        var merged = await window.PDFMerge.merge(groups.pdf, signal, function (done, count) { el('progress').value = done / count * 100; text('progressText', '正在合并 PDF：' + done + ' / ' + count + ' 个文件'); });
        if (signal.cancelled) throw new Error('已取消');
        resultURL = URL.createObjectURL(merged); result(outputName(), resultURL, false);
      } else {
        var blob = await core.imagesPDF(groups[mode], { paper: el('paper').value, orientation: el('orientation').value, margin: Number(el('margin').value) }, signal, function (done, count) { el('progress').value = done / count * 100; text('progressText', '正在生成 PDF：' + done + ' / ' + count + ' 页'); });
        if (signal.cancelled) throw new Error('已取消'); resultURL = URL.createObjectURL(blob); result(outputName(), resultURL, false);
      }
    } catch (error) { message(signal.cancelled ? '已取消处理，文件列表已保留。' : error.message, signal.cancelled); }
    finally { setBusy(false); }
  }
  ['zip','images','word','pdf','html'].forEach(function (name) { el(name + 'Tab').onclick = function () { setMode(name); }; });
  el('chooseBtn').onclick = function () { el('fileInput').click(); };
  el('fileInput').onchange = function () { var files = this.files; receiveFiles(files); this.value = ''; };
  el('clearBtn').onclick = function () { revokeItems(groups[mode]); groups[mode] = []; if (mode === 'zip') zipLabel = ''; invalidate(); render(); };
  el('sortBtn').onclick = function () { groups[mode].sort(function (a, b) { return core.naturalCompare(a.name, b.name); }); invalidate(); render(); };
  ['paper','orientation','margin','outputName','htmlPaper','htmlOrientation','htmlLayout','htmlWidth','htmlWait'].forEach(function (id) { el(id).onchange = function () { invalidate(); update(); }; });
  el('convertBtn').onclick = convert;
  el('retryService').onclick = checkService; el('retryHTMLService').onclick = checkService;
  el('cancelBtn').onclick = function () { signal.cancelled = true; if (signal.abort) signal.abort(); if (xhr) xhr.abort(); text('progressText', '正在取消…'); };
  var drop = el('dropzone');
  ['dragenter','dragover'].forEach(function (event) { drop.addEventListener(event, function (e) { e.preventDefault(); if (!busy && dragIndex < 0) drop.classList.add('over'); }); });
  ['dragleave','drop'].forEach(function (event) { drop.addEventListener(event, function (e) { e.preventDefault(); drop.classList.remove('over'); }); });
  drop.addEventListener('drop', function (e) { if (dragIndex < 0) receiveFiles(e.dataTransfer.files); });
  window.addEventListener('dragover', function (e) { e.preventDefault(); }); window.addEventListener('drop', function (e) { e.preventDefault(); });
  window.addEventListener('beforeunload', function (e) { if (busy) { e.preventDefault(); e.returnValue = '文件正在处理'; } });
  setMode(location.hash === '#html' ? 'html' : 'zip');
})();
