/* Each job gets a disposable worker: cancel/timeout also interrupts parsing. */
(function () {
  'use strict';
  function run(action, items, signal, progress) {
    return new Promise(function (resolve, reject) {
      var worker, blobURL, timer, settled = false;
      function finish(error, result) {
        if (settled) return;
        settled = true; clearTimeout(timer); signal.abort = null;
        if (worker) worker.terminate();
        if (blobURL) URL.revokeObjectURL(blobURL);
        if (error) reject(error); else resolve(result);
      }
      signal.abort = function () { finish(new Error('已取消')); };
      if (signal.cancelled) { signal.abort(); return; }
      try {
        var source = document.getElementById('pdfMergeWorkerSource');
        if (source.textContent.trim()) {
          blobURL = URL.createObjectURL(new Blob([source.textContent], { type: 'text/javascript' }));
          worker = new Worker(blobURL);
        } else worker = new Worker(new URL(source.getAttribute('data-src'), document.baseURI).href);
        worker.onmessage = function (event) {
          var value = event.data;
          if (value.type === 'progress') { if (progress) progress(value.done, value.total); }
          else if (value.type === 'error') finish(new Error(value.message));
          else if (value.type === 'result') finish(null, value);
        };
        worker.onerror = function (event) { event.preventDefault(); finish(new Error('PDF 处理组件无法运行，请刷新页面或使用较新的浏览器')); };
        timer = setTimeout(function () { finish(new Error('PDF 处理超过 2 分钟，请减少文件或页数后重试')); }, 120000);
        worker.postMessage({ action: action, items: items.map(function (item) { return { name: item.name, file: item.file }; }) });
      } catch (error) { finish(new Error('当前浏览器无法运行 PDF 合并，请使用较新的 Chrome、Edge 或 Firefox')); }
    });
  }
  window.PDFMerge = { inspect: function (items, signal, progress) { return run('inspect', items, signal, progress); },
    merge: async function (items, signal, progress) { return (await run('merge', items, signal, progress)).blob; } };
})();
