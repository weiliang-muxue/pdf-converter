/* Pinned local dependency. The single-file HTML inlines it before this worker. */
if (typeof PDFLib === 'undefined') importScripts('pdf-lib.min.js');
(function () {
  'use strict';
  var limit = 200 * 1024 * 1024, maxPages = 1000;
  function fail(message) { var error = new Error(message); error.userMessage = message; throw error; }
  self.onmessage = async function (event) {
    var job = event.data, current = '';
    try {
      if (!job || !Array.isArray(job.items) || !job.items.length || job.items.length > 200) fail('一次最多处理 200 个 PDF');
      if (job.items.reduce(function (n, item) { return n + item.file.size; }, 0) > limit) fail('PDF 总大小不能超过 200 MB');
      var output = job.action === 'merge' ? await PDFLib.PDFDocument.create() : null;
      var counts = [], total = 0;
      for (var i = 0; i < job.items.length; i++) {
        var item = job.items[i]; current = item.name;
        if (!/\.pdf$/i.test(item.name) || !item.file.size || item.file.size > 50 * 1024 * 1024) fail('请选择非空且不超过 50 MB 的 PDF');
        var bytes = new Uint8Array(await item.file.arrayBuffer());
        var header = String.fromCharCode.apply(null, bytes.subarray(0, 1024));
        if (!/%PDF-\d\.\d/.test(header)) fail('文件不是有效的 PDF');
        var source = await PDFLib.PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true, parseSpeed: 20 });
        if (source.isEncrypted) fail('不支持加密 PDF，请先解除密码保护');
        if (source.catalog.has(PDFLib.PDFName.of('Perms'))) fail('含数字签名的 PDF 请先另存为普通 PDF');
        if (source.catalog.has(PDFLib.PDFName.of('AcroForm'))) {
          var form = source.getForm();
          if (form.hasXFA() || form.getFields().length) fail('含可填写表单或数字签名，请先打印为普通 PDF 再合并');
        }
        var count = source.getPageCount();
        if (!count) fail('PDF 没有可合并的页面');
        total += count;
        if (total > maxPages) fail('合并后最多支持 1000 页，请分批处理');
        counts.push(count);
        if (output) {
          var pages = await output.copyPages(source, source.getPageIndices());
          pages.forEach(function (page) { output.addPage(page); });
        }
        self.postMessage({ type: 'progress', done: i + 1, total: job.items.length });
      }
      if (output) {
        output.setProducer('PDF 文件工坊');
        var result = await output.save({ addDefaultPage: false, objectsPerTick: 20 });
        if (result.length > limit) fail('合并结果超过 200 MB，请减少文件后重试');
        self.postMessage({ type: 'result', blob: new Blob([result], { type: 'application/pdf' }), counts: counts });
      } else self.postMessage({ type: 'result', counts: counts });
    } catch (error) {
      var message = error.name === 'EncryptedPDFError' ? '不支持加密 PDF，请先解除密码保护' : (error.userMessage || 'PDF 损坏或结构不支持，请重新导出后重试');
      self.postMessage({ type: 'error', message: (current ? current + '：' : '') + message });
    }
  };
})();
