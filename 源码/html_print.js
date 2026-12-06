// Runs only in the disposable rendering page; never changes the uploaded HTML.
(async function (options) {
  const set = (node, name, value) => node.style.setProperty(name, value, 'important');
  const hide = node => set(node, 'display', 'none');
  const visible = node => node.getBoundingClientRect().height > 0;
  const chartHost = '[_echarts_instance_],[data-highcharts-chart],.js-plotly-plot';
  const graphics = chartHost + ',canvas,svg,img';
  const analysis = '[data-pdf-analysis],.analysis,.analysis-box,.analysis-block,.analysis-card,.summary-box,[class*="analysis" i],[class*="commentary" i]';
  function fitMetricCards() {
    const groups = new Map();
    const candidates = document.querySelectorAll('div,article,li,section');
    for (const card of candidates) {
      const parent = card.parentElement;
      if (!parent || parent.children.length < 2 || parent.children.length > 150) continue;
      const cls = typeof card.className === 'string' ? card.className : '';
      const group = typeof parent.className === 'string' ? parent.className : '';
      const layout = getComputedStyle(parent).display;
      const named = /stat|metric|kpi|indicator|index-card|data-card/i;
      if (!/grid|flex/.test(layout) && !named.test(cls)) continue;
      if (!named.test(cls+' '+group) && !/card|tile/i.test(cls) &&
          (layout !== 'grid' || card.childElementCount < 2)) continue;
      const content = card.textContent.trim();
      if (!/\d/.test(content) || content.length > 450 || card.closest(chartHost + ',figure,[class*="legend" i]')) continue;
      const box = card.getBoundingClientRect();
      if (!box.width || !box.height || box.height > 330 || box.width > 450) continue;
      if (Array.from(card.querySelectorAll(graphics)).some(el => el.getBoundingClientRect().height > 44)) continue;
      const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
      const range = document.createRange(), rects = [];
      let clipped = false;
      while (walker.nextNode()) {
        if (!walker.currentNode.textContent.trim()) continue;
        range.selectNodeContents(walker.currentNode);
        for (const r of range.getClientRects()) {
          if (!r.height || !r.width) continue;
          if (r.left < box.left - 1 || r.right > box.right + 1 || r.bottom > box.bottom + 1 || r.top < box.top - 1 ||
              rects.some(s => Math.min(r.right,s.right)-Math.max(r.left,s.left)>2 &&
                Math.min(r.bottom,s.bottom)-Math.max(r.top,s.top)>Math.min(r.height,s.height)*.45)) clipped = true;
          rects.push(r);
        }
      }
      const elems = [card, ...card.querySelectorAll('div,span,p,strong,small,b')];
      if (!clipped) clipped = elems.some(el => {
        const css = getComputedStyle(el);
        return el.clientWidth && ((css.overflowX !== 'visible' && el.scrollWidth > el.clientWidth+1) ||
          (css.overflowY !== 'visible' && el.scrollHeight > el.clientHeight+1));
      });
      if (!groups.has(parent)) groups.set(parent, []);
      groups.get(parent).push({card, clipped});
    }
    for (const [parent, entries] of groups) {
      // Native grid/flex fragmentation can keep one row while moving the next.
      // Identify the group even if none of its cards needed width repairs.
      const peers = Array.from(parent.children).filter(visible);
      if (entries.length >= 2 && entries.length === peers.length &&
          /grid|flex/.test(getComputedStyle(parent).display) &&
          !parent.closest('[data-pdf-metric]')) {
        parent.dataset.pdfMetricGroup='1';
        for (const {card} of entries) card.dataset.pdfMetric='1';
      }
      if (!entries.some(e => e.clipped)) continue;
      const css = getComputedStyle(parent);
      if (entries.length >= 2 && entries.length === Array.from(parent.children).filter(visible).length) {
        if (css.display.includes('grid')) {
          const gap = parseFloat(css.columnGap) || 0;
          const current = new Set(entries.map(e => Math.round(e.card.getBoundingClientRect().left))).size;
          const columns = Math.max(1, Math.min(current, Math.floor((parent.clientWidth + gap)/(200 + gap))));
          set(parent,'grid-template-columns','repeat('+columns+', minmax(0,1fr))');
          set(parent,'grid-template-rows','none'); set(parent,'grid-auto-rows','auto');
        } else if (css.display.includes('flex') && css.flexDirection.startsWith('row')) {
          set(parent,'flex-wrap','wrap');
          for (const {card} of entries) set(card,'flex','1 1 200px');
        }
        set(parent,'height','auto'); set(parent,'max-height','none');
      }
      for (const {card,clipped} of entries) {
        if (!clipped) continue;
        set(card,'height','auto'); set(card,'max-height','none'); set(card,'min-width','0');
        card.dataset.pdfMetric = '1';
        for (const el of [card,...card.querySelectorAll('div,span,p,strong,small,b')]) {
          if (!el.textContent.trim()) continue;
          const cs=getComputedStyle(el);
          if (cs.position === 'absolute') set(el,'position','static');
          if (cs.display.includes('flex') && cs.flexDirection.startsWith('row')) {
            set(el,'flex-wrap','wrap'); set(el,'row-gap','2px');
          }
          if (cs.whiteSpace === 'nowrap' || cs.whiteSpace === 'pre') set(el,'white-space','normal');
          if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible' || el.scrollHeight > el.clientHeight+1) {
            set(el,'overflow','visible'); set(el,'height','auto'); set(el,'max-height','none');
            set(el,'-webkit-line-clamp','unset');
          }
          set(el,'max-width','100%'); set(el,'min-width','0'); set(el,'overflow-wrap','anywhere');
        }
      }
    }
  }
  if (options.prepare) {
    if (options.autoWait) {
      let lastChange = performance.now();
      const observer = new MutationObserver(() => { lastChange = performance.now(); });
      observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true,characterData:true});
      const deadline = lastChange + 6000;
      try {
        do {
          await new Promise(resolve => setTimeout(resolve,125));
          const animating = Array.from(document.querySelectorAll('[_echarts_instance_]')).some(el => {
            const animation = window.echarts?.getInstanceByDom?.(el)?.getZr?.()?.animation;
            return typeof animation?.isFinished === 'function' && !animation.isFinished();
          });
          if (!animating && document.fonts.status === 'loaded' && Array.from(document.images).every(img=>img.complete) &&
              performance.now()-lastChange >= 450) break;
        } while (performance.now() < deadline);
      } finally { observer.disconnect(); }
    }
    document.querySelectorAll('[data-pdf-hide],.no-print,.noprint,.print-hide,.quick-nav,.floating-nav,.nav-toggle,.toc-toggle,.sidebar-toggle,[aria-label="快捷导航"],[title="快捷导航"]').forEach(hide);
    const actionText = /^(查看\s*pdf\s*(版本)?|打印(版|页面)?|导出\s*pdf|快捷导航|返回顶部)$/i;
    document.querySelectorAll('button,a,[role="button"],input[type="button"]').forEach(node => {
      const label = (node.innerText || node.value || node.getAttribute('aria-label') || node.title || '').trim();
      if (actionText.test(label)) hide(node);
    });
    document.querySelectorAll('body *').forEach(node => {
      const css = getComputedStyle(node), box = node.getBoundingClientRect();
      if (!['fixed','sticky'].includes(css.position) || !box.height) return;
      const name = node.id + ' ' + (typeof node.className === 'string' ? node.className : '');
      const navigation = node.matches('nav,[role="navigation"]') || /(?:quick|float|side|anchor|toc)[-_]?(?:nav|menu)|(?:nav|toc|sidebar)[-_]?(?:toggle|trigger|handle|drawer)|back[-_]?top/i.test(name);
      const sideHandle = box.width <= 80 && box.height <= 240 &&
        (box.left < 90 || box.right > innerWidth - 90) &&
        (node.matches('button,[role="button"]') || node.hasAttribute('onclick') || /nav|toggle|handle|menu/i.test(name));
      if (navigation || sideHandle) hide(node);
    });
    const style = document.createElement('style');
    style.textContent = '@page{size:auto!important;margin:'+options.pageInsetMM+'mm 0!important}html{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}*,*::before,*::after{animation-play-state:paused!important;transition:none!important}p,li{orphans:3;widows:3}';
    document.head.appendChild(style);
    if (options.readable) fitMetricCards();
    if (options.long) document.querySelectorAll('body,body *').forEach(node => {
      ['break-before','break-after','break-inside','page-break-before','page-break-after','page-break-inside'].forEach(name => set(node,name,'auto'));
    });
    return true;
  }
  const maxHeight = options.pageHeight - 4;
  const flow = new Set(), protectedBlock = '[data-pdf-keep],[data-pdf-metric],figure,figcaption,.legend,.chart-legend,'+chartHost;
  {
    for (const label of document.querySelectorAll('span,b,strong,div,h3,h4')) {
      if (label.childElementCount || !/^(图表分析|本节分析|板块总体分析)$/.test(label.textContent.trim())) continue;
      let block=label.parentElement;
      while (block && block !== document.body && block.textContent.trim() === label.textContent.trim()) block=block.parentElement;
      if (block && block !== document.body && !block.querySelector(chartHost+',canvas')) block.dataset.pdfAnalysis='1';
    }
    const openParents = node => {
      for (let p=node; p && !p.matches(protectedBlock) && p!==document.body; p=p.parentElement) {
        if (flow.has(p)) break;
        flow.add(p);
      }
    };
    for (const group of document.querySelectorAll('[data-pdf-metric-group]')) openParents(group);
    for (const node of document.querySelectorAll(analysis)) {
      if (!node.matches('div,section,article,aside,ul,ol,blockquote,p,li,dl') ||
          node.closest(protectedBlock) || !node.textContent.trim()) continue;
      openParents(node);
      for (const child of node.querySelectorAll('div,section,p,ul,ol,li,dl,dd,blockquote')) {
        if (!child.closest(protectedBlock) && !child.querySelector(graphics)) flow.add(child);
      }
      // A badge on its own line must travel with the start of the analysis.
      // An inline badge followed by block text needs a block-level break rule.
      const first = node.firstElementChild;
      if (first && first.nextElementSibling && first.textContent.trim().length <= 32 &&
          first.getBoundingClientRect().bottom <= first.nextElementSibling.getBoundingClientRect().top+1) {
        let heading = first;
        if (/^inline/.test(getComputedStyle(first).display)) {
          heading=document.createElement('div'); first.before(heading); heading.appendChild(first);
        }
        set(heading,'break-after','avoid');
      }
    }
    // Keep each chart with its caption. A container with multiple separate
    // figures is not itself one chart.
    for (const chart of document.querySelectorAll('figure,.chart-card,.chart-panel')) {
      const parent=chart.parentElement;
      if (parent && Array.from(parent.children).some(other=>other!==chart &&
          other.matches('figure,.chart-card,.chart-panel'))) openParents(parent);
    }
    for (const node of flow) {
      set(node,'break-inside','auto');
      set(node,'orphans','2'); set(node,'widows','2');
      const display=getComputedStyle(node).display;
      if (display==='inline-block' || display==='inline-grid' || display==='inline-flex') {
        set(node,'display',display==='inline-block'?'block':display.slice(7));
      }
    }
    // Reports may put a forced break on either side of a chart's analysis, or
    // on an empty separator between them. Let Chromium fit this particular
    // transition, while preserving deliberate starts of unrelated chapters.
    const forced = value => /^(page|always|left|right|recto|verso)$/.test(value);
    const related = 'figure,.chart-card,.chart-panel,.chart-container,.legend,.chart-legend,[data-pdf-metric-group],'+analysis+','+chartHost;
    for (const content of document.querySelectorAll(analysis+',[data-pdf-metric-group]')) {
      if (!flow.has(content) || content.closest('[data-pdf-keep]')) continue;
      let start=content;
      while (!start.previousElementSibling && start.parentElement && flow.has(start.parentElement) &&
             !start.parentElement.matches('section,article,main')) start=start.parentElement;
      let prev=start.previousElementSibling;
      const separator=prev && !prev.childElementCount && !prev.textContent.trim() &&
        (forced(getComputedStyle(prev).breakBefore) || forced(getComputedStyle(prev).breakAfter)) ? prev : null;
      if (separator) prev=separator.previousElementSibling;
      if (!prev || prev.matches('[data-pdf-keep],section,article,main') ||
          !(prev.matches(related) || prev.querySelector(related))) continue;
      if (separator) hide(separator);
      if (forced(getComputedStyle(prev).breakAfter)) set(prev,'break-after','auto');
      for (let part=content; part; part=part.parentElement) {
        if (forced(getComputedStyle(part).breakBefore)) set(part,'break-before','auto');
        if (part===start) break;
      }
    }
  }
  const avoid = node => {
    if (!node || !visible(node)) return;
    const box = node.getBoundingClientRect();
    // An oversized block must remain splittable to avoid blank pages/clipping.
    if (box.height <= maxHeight && !flow.has(node)) {
      set(node, 'break-inside', 'avoid'); set(node, 'page-break-inside', 'avoid');
    }
  };
  document.querySelectorAll('body *').forEach(node => {
    if (node.getBoundingClientRect().height > maxHeight) {
      set(node, 'break-inside', 'auto'); set(node, 'page-break-inside', 'auto');
    }
  });
  document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"],.section-title,.chart-title,.panel-title').forEach(node => {
    set(node, 'break-after', 'avoid'); set(node, 'page-break-after', 'avoid'); avoid(node);
  });
  document.querySelectorAll('p,li,tr,blockquote,figcaption,dl,[data-pdf-keep],.card,.stat-card,.stats-card,.metric-card,.kpi-card,.analysis,.analysis-box,.analysis-block,.analysis-card,.summary-box,.legend,.chart-legend,.legend-container').forEach(avoid);
  document.querySelectorAll('[data-pdf-metric]').forEach(avoid);
  // Small bordered/colored report blocks often have project-specific class names.
  document.querySelectorAll('div,aside,article').forEach(node => {
    const box = node.getBoundingClientRect();
    if (box.height < 24 || box.height > maxHeight * .45 || !node.textContent.trim()) return;
    const css = getComputedStyle(node);
    if (parseFloat(css.borderLeftWidth) > 0 || css.boxShadow !== 'none' ||
        (parseFloat(css.borderRadius) > 0 && css.backgroundColor !== 'rgba(0, 0, 0, 0)')) avoid(node);
  });
  const charts = '[_echarts_instance_],[data-highcharts-chart],.js-plotly-plot,canvas,svg,img';
  document.querySelectorAll(charts).forEach(node => {
    let root = node.closest('[_echarts_instance_],[data-highcharts-chart],.js-plotly-plot') || node;
    let box = root.getBoundingClientRect();
    if (box.height < 40) return; // Icons must not pull an entire section to the next page.
    for (let parent = root.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      const rect = parent.getBoundingClientRect();
      if (rect.height > maxHeight || rect.width > box.width * 1.35 + 40) break;
      if (flow.has(parent) ||
          (root.matches('figure,.chart-card,.chart-panel') && parent.children.length > 1)) break;
      const named = parent.matches('figure,.card,.chart-card,.chart-container,.chart-panel,.panel,.report-card');
      const compact = rect.height <= box.height + 260 && rect.width <= box.width + 100;
      if (!named && !compact) break;
      root = parent; box = rect;
    }
    avoid(root);
  });
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  return true;
})
