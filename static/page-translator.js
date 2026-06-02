/**
 * AI Page Translator — 自动页面翻译悬浮窗
 *
 * 用法:
 *   书签栏 → 新建书签 → URL 粘贴下方 BOOKMARKLET 那一行
 *   或直接把本文件内容复制到浏览器 Console 回车
 *
 * 功能:
 *   - 右下角悬浮开关（绿色=开 / 红色=关），状态存 localStorage
 *   - 开启后翻译页面所有可见文本（自动识别中/英/俄 → 默认译中文）
 *   - MutationObserver 监听新增内容，500ms 防抖后自动翻译
 *   - 关闭后恢复原文（通过 data-original 属性）
 *   - 移动端兼容：按钮 48x48px，触摸事件，无 hover 依赖
 */

(function () {
  'use strict';

  if (window.__AI_TR_LOADED) return;
  window.__AI_TR_LOADED = true;

  // ═══════════════════════════════════════════════════════
  // ★ API 地址 — 自动从脚本加载地址推导（无需手动改）
  // ═══════════════════════════════════════════════════════
  var API_BASE = 'http://127.0.0.1:5000'; // fallback

  (function () {
    var scripts = document.querySelectorAll('script[src*="page-translator.js"]');
    if (scripts.length) {
      var u = document.createElement('a');
      u.href = scripts[scripts.length - 1].src;
      API_BASE = u.protocol + '//' + u.host;
    }
  })();

  var TRANSLATE_URL = API_BASE + '/api/translate';
  var DEBOUNCE_MS = 500;
  var CONCURRENCY = 3;

  // ═══════════════════════════════════════════════════════
  // 语言检测 + 目标映射
  // ═══════════════════════════════════════════════════════
  function detectLang(text) {
    var cjk = (text.match(/[一-鿿㐀-䶿　-〿＀-￯]/g) || []).length;
    var cyr = (text.match(/[А-яЁё]/g) || []).length;
    var lat = (text.match(/[a-zA-Z]{2,}/g) || []).length;
    if (cjk > lat && cjk > cyr) return 'zh';
    if (cyr > lat && cyr > cjk) return 'ru';
    return 'en';
  }

  function defaultTarget(sourceLang) {
    return sourceLang === 'zh' ? 'en' : 'zh';
  }

  // ═══════════════════════════════════════════════════════
  // 翻译缓存 Map<"text::target", "translation">
  // ═══════════════════════════════════════════════════════
  var translateCache = new Map();

  // ═══════════════════════════════════════════════════════
  // DOM 工具: 收集需要翻译的可见文本节点
  // ═══════════════════════════════════════════════════════
  var SKIP_TAGS = {
    SCRIPT: 1, STYLE: 1, CODE: 1, PRE: 1, NOSCRIPT: 1,
    IFRAME: 1, SVG: 1, TEXTAREA: 1, INPUT: 1, SELECT: 1,
    CANVAS: 1, VIDEO: 1, AUDIO: 1, OBJECT: 1, MATH: 1
  };

  function ancestorSkip(node) {
    var el = node.nodeType === 3 ? node.parentElement : node;
    while (el && el !== document.body && el !== document.documentElement) {
      if (!el || !el.tagName) break;
      if (SKIP_TAGS[el.tagName]) return true;
      if (el.hasAttribute('data-original')) return true;   // 已翻译过
      if (el.getAttribute('contenteditable') === 'true') return true;
      if (el.id && el.id.indexOf('__ai_tr_') === 0) return true;
      el = el.parentElement;
    }
    return false;
  }

  function isNodeVisible(node) {
    var el = node.nodeType === 3 ? node.parentElement : node;
    if (!el || !el.offsetParent && el.offsetWidth === 0 && el.offsetHeight === 0) {
      // offsetParent 为 null 可能是 display:none 或 position:fixed
      // 简单检查: 如果完全不可见就跳过
      var rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
      if (!rect || (rect.width === 0 && rect.height === 0)) return false;
    }
    // computed style
    if (el.nodeType === 1 && window.getComputedStyle) {
      var cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      if (parseFloat(cs.opacity) === 0) return false;
    }
    return true;
  }

  function isMeaningful(text) {
    if (!text || text.trim().length < 2) return false;
    // 至少包含一个非标点的字母/汉字/西里尔
    return /[^\s\d\p{P}\p{S}]{2,}/u.test(text.trim());
  }

  function collectTextNodes(root) {
    root = root || document.body;
    var nodes = [];
    var walker = document.createTreeWalker(root, 4 /* SHOW_TEXT */, null, false);
    var n;
    while ((n = walker.nextNode())) {
      if (ancestorSkip(n)) continue;
      if (!isNodeVisible(n)) continue;
      if (!isMeaningful(n.textContent)) continue;
      // 父元素已经是我们创建的翻译包装
      if (n.parentElement && n.parentElement.hasAttribute('data-original')) continue;
      nodes.push(n);
    }
    return nodes;
  }

  // ═══════════════════════════════════════════════════════
  // 调用翻译 API
  // ═══════════════════════════════════════════════════════
  function apiTranslate(text, sourceLang, targetLang) {
    var key = text + '::' + targetLang;
    if (translateCache.has(key)) {
      return Promise.resolve(translateCache.get(key));
    }
    return fetch(TRANSLATE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: text,
        source_lang: sourceLang,
        target_lang: targetLang
      })
    })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (data.error) throw new Error(data.error);
        var result = data.translation;
        translateCache.set(key, result);
        return result;
      })
      .catch(function (e) {
        console.warn('[AI Translator] API error:', e.message);
        return null;
      });
  }

  // ═══════════════════════════════════════════════════════
  // 替换 / 恢复 文本
  // ═══════════════════════════════════════════════════════
  function replaceNode(textNode, translation, original) {
    try {
      if (!textNode.parentNode || !document.contains(textNode)) return false;
      var span = document.createElement('span');
      span.setAttribute('data-original', original);
      span.textContent = translation;
      span.style.cssText = 'color:inherit;font:inherit;';
      textNode.parentNode.replaceChild(span, textNode);
      return true;
    } catch (e) { return false; }
  }

  function restoreNode(el) {
    try {
      var orig = el.getAttribute('data-original');
      if (orig != null) {
        var parent = el.parentNode;
        el.textContent = orig;
        el.removeAttribute('data-original');
        if (parent) {
          parent.replaceChild(document.createTextNode(orig), el);
          parent.normalize();
        }
      }
    } catch (e) { /* node removed */ }
  }

  function restoreAll() {
    var nodes = document.querySelectorAll('[data-original]');
    // 倒序遍历，避免嵌套问题
    for (var i = nodes.length - 1; i >= 0; i--) {
      restoreNode(nodes[i]);
    }
  }

  // ═══════════════════════════════════════════════════════
  // 批量翻译页面文本（去重 + 并发）
  // ═══════════════════════════════════════════════════════
  var translateTaskId = 0;

  function translatePage(sourceLang, targetLang) {
    var taskId = ++translateTaskId;
    var nodes = collectTextNodes();
    // 按文本去重 — 相同原文只调一次 API
    var textToNodes = new Map();
    for (var i = 0; i < nodes.length; i++) {
      var t = nodes[i].textContent.trim();
      if (!textToNodes.has(t)) textToNodes.set(t, []);
      textToNodes.get(t).push(nodes[i]);
    }

    var entries = Array.from(textToNodes.entries());
    var active = 0;
    var index = 0;
    var autoSrc = !sourceLang || sourceLang === 'auto';

    function next() {
      if (active >= CONCURRENCY || index >= entries.length) return;

      var entry = entries[index++];
      var text = entry[0], nodeList = entry[1];
      var src = autoSrc ? detectLang(text) : sourceLang;
      var tgt = targetLang || defaultTarget(src);
      active++;

      apiTranslate(text, src, tgt).then(function (result) {
        if (taskId !== translateTaskId) return; // 任务已被取消
        if (result && result !== text) {
          for (var j = 0; j < nodeList.length; j++) {
            replaceNode(nodeList[j], result, text);
          }
        }
        active--;
        next();
        next();
      });
    }

    // 启动并发 worker
    for (var w = 0; w < CONCURRENCY; w++) next();
  }

  // ═══════════════════════════════════════════════════════
  // MutationObserver + 防抖
  // ═══════════════════════════════════════════════════════
  var observer = null;
  var debounceTimer = null;

  function startObserving(srcLang, tgtLang) {
    if (observer) return;
    observer = new MutationObserver(function () {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(function () {
        translatePage(srcLang, tgtLang);
      }, DEBOUNCE_MS);
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true
    });
  }

  function stopObserving() {
    if (observer) { observer.disconnect(); observer = null; }
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }

  // ═══════════════════════════════════════════════════════
  // UI: 悬浮按钮 + 语言选择
  // ═══════════════════════════════════════════════════════
  var STORE_KEY = '__ai_tr_on';
  var LANG_KEY = '__ai_tr_tgt';
  var SRC_KEY  = '__ai_tr_src';

  function createUI() {
    // — 容器 —
    var box = document.createElement('div');
    box.id = '__ai_tr_box';
    box.style.cssText =
      'position:fixed;bottom:24px;right:24px;z-index:2147483646;' +
      'display:flex;flex-direction:column;align-items:flex-end;gap:8px;';
    box.innerHTML =
      '<div id="__ai_tr_popup" style="display:none;flex-direction:column;gap:6px;' +
      'background:#1e1e2e;color:#cdd6f4;border-radius:10px;padding:10px 12px;' +
      'box-shadow:0 4px 24px rgba(0,0,0,.45);font:13px -apple-system,BlinkMacSystemFont,sans-serif;min-width:180px;">' +
      // — 源语言行 —
      '<span style="font-size:10px;color:#6c7086;letter-spacing:.5px;">源语言</span>' +
      '<div style="display:flex;gap:4px;margin-bottom:2px;">' +
      '<button id="__ai_tr_src_auto" style="padding:4px 8px;border-radius:14px;border:1px solid #45475a;' +
      'background:transparent;color:#cdd6f4;font-size:11px;cursor:pointer;min-height:30px;min-width:36px;' +
      'touch-action:manipulation;-webkit-tap-highlight-color:transparent;">自动</button>' +
      '<button id="__ai_tr_src_zh" style="padding:4px 8px;border-radius:14px;border:1px solid #45475a;' +
      'background:transparent;color:#cdd6f4;font-size:11px;cursor:pointer;min-height:30px;min-width:36px;' +
      'touch-action:manipulation;-webkit-tap-highlight-color:transparent;">中文</button>' +
      '<button id="__ai_tr_src_en" style="padding:4px 8px;border-radius:14px;border:1px solid #45475a;' +
      'background:transparent;color:#cdd6f4;font-size:11px;cursor:pointer;min-height:30px;min-width:36px;' +
      'touch-action:manipulation;-webkit-tap-highlight-color:transparent;">EN</button>' +
      '<button id="__ai_tr_src_ru" style="padding:4px 8px;border-radius:14px;border:1px solid #45475a;' +
      'background:transparent;color:#cdd6f4;font-size:11px;cursor:pointer;min-height:30px;min-width:36px;' +
      'touch-action:manipulation;-webkit-tap-highlight-color:transparent;">РУ</button>' +
      '</div>' +
      // — 目标语言行 —
      '<span style="font-size:10px;color:#6c7086;letter-spacing:.5px;">→ 目标语言</span>' +
      '<div style="display:flex;gap:4px;">' +
      '<button id="__ai_tr_tgt_zh" style="padding:4px 8px;border-radius:14px;border:1px solid #45475a;' +
      'background:transparent;color:#cdd6f4;font-size:11px;cursor:pointer;min-height:30px;min-width:36px;' +
      'touch-action:manipulation;-webkit-tap-highlight-color:transparent;">中文</button>' +
      '<button id="__ai_tr_tgt_en" style="padding:4px 8px;border-radius:14px;border:1px solid #45475a;' +
      'background:transparent;color:#cdd6f4;font-size:11px;cursor:pointer;min-height:30px;min-width:36px;' +
      'touch-action:manipulation;-webkit-tap-highlight-color:transparent;">EN</button>' +
      '<button id="__ai_tr_tgt_ru" style="padding:4px 8px;border-radius:14px;border:1px solid #45475a;' +
      'background:transparent;color:#cdd6f4;font-size:11px;cursor:pointer;min-height:30px;min-width:36px;' +
      'touch-action:manipulation;-webkit-tap-highlight-color:transparent;">РУ</button>' +
      '</div></div>' +
      '<button id="__ai_tr_btn" style="width:48px;height:48px;border-radius:50%;border:none;' +
      'cursor:pointer;box-shadow:0 4px 20px rgba(0,0,0,.45);touch-action:manipulation;' +
      '-webkit-tap-highlight-color:transparent;user-select:none;display:flex;align-items:center;' +
      'justify-content:center;font-size:20px;transition:background .2s,box-shadow .2s;">' +
      '<svg id="__ai_tr_icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"' +
      'style="width:22px;height:22px;pointer-events:none;">' +
      '<path d="M5 8l3-3 3 3M11 5H5"/><path d="M12 22l-3-3-3 3"/><path d="M20 22l-4-4-4 4"/>' +
      '<path d="M22 16l-3-3-3 3"/></svg></button>';

    document.body.appendChild(box);

    // — 元素引用 —
    var btn = document.getElementById('__ai_tr_btn');
    var popup = document.getElementById('__ai_tr_popup');
    var srcAuto = document.getElementById('__ai_tr_src_auto');
    var srcZh   = document.getElementById('__ai_tr_src_zh');
    var srcEn   = document.getElementById('__ai_tr_src_en');
    var srcRu   = document.getElementById('__ai_tr_src_ru');
    var tgtZh   = document.getElementById('__ai_tr_tgt_zh');
    var tgtEn   = document.getElementById('__ai_tr_tgt_en');
    var tgtRu   = document.getElementById('__ai_tr_tgt_ru');
    var srcBtns = [srcAuto, srcZh, srcEn, srcRu];
    var tgtBtns = [tgtZh, tgtEn, tgtRu];

    // — 状态 —
    var on = localStorage.getItem(STORE_KEY) === '1';
    var sourceLang = localStorage.getItem(SRC_KEY) || 'auto';
    var targetLang = localStorage.getItem(LANG_KEY) || 'zh';

    // — 按钮高亮 —
    function updateColor() {
      if (on) {
        btn.style.background = '#16a34a';
        btn.style.color = '#fff';
        btn.style.boxShadow = '0 0 20px rgba(22,163,74,.45)';
      } else {
        btn.style.background = '#dc2626';
        btn.style.color = '#fff';
        btn.style.boxShadow = '0 4px 20px rgba(0,0,0,.45)';
      }
      srcBtns.forEach(function (b) {
        var v = b.getAttribute('id').replace('__ai_tr_src_', '');
        b.style.background = v === sourceLang ? '#6c7086' : 'transparent';
        b.style.borderColor = v === sourceLang ? '#6c7086' : '#45475a';
      });
      tgtBtns.forEach(function (b) {
        var v = b.getAttribute('id').replace('__ai_tr_tgt_', '');
        b.style.background = v === targetLang ? '#6c7086' : 'transparent';
        b.style.borderColor = v === targetLang ? '#6c7086' : '#45475a';
      });
      // 源=目标时给目标高亮一个警告色
      if (sourceLang !== 'auto' && sourceLang === targetLang) {
        tgtBtns.forEach(function (b) {
          var v = b.getAttribute('id').replace('__ai_tr_tgt_', '');
          if (v === targetLang) { b.style.background = '#eab308'; b.style.borderColor = '#eab308'; }
        });
      }
    }

    // — 翻译当前页面（使用当前源/目标设置）—
    function doTranslate() {
      startObserving(targetLang);
      translatePage(sourceLang, targetLang);
    }

    // — 开启翻译 —
    function enable() {
      on = true;
      localStorage.setItem(STORE_KEY, '1');
      updateColor();
      doTranslate();
    }

    // — 关闭翻译 —
    function disable() {
      on = false;
      localStorage.setItem(STORE_KEY, '0');
      updateColor();
      stopObserving();
      restoreAll();
    }

    // — 切换源语言 —
    function setSource(lang) {
      sourceLang = lang;
      localStorage.setItem(SRC_KEY, lang);
      updateColor();
      if (on) {
        restoreAll();
        translateCache.clear();
        doTranslate();
      }
    }

    // — 切换目标语言 —
    function setTarget(lang) {
      targetLang = lang;
      localStorage.setItem(LANG_KEY, lang);
      updateColor();
      if (on) {
        restoreAll();
        translateCache.clear();
        doTranslate();
      }
    }

    // — 事件绑定 —
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (on) { disable(); } else { enable(); }
    });
    btn.addEventListener('touchend', function (e) {
      e.stopPropagation();
      e.preventDefault();
      if (on) { disable(); } else { enable(); }
    });

    // 长按弹出语言选择
    var longPress;
    btn.addEventListener('touchstart', function (e) {
      longPress = setTimeout(function () {
        e.preventDefault();
        popup.style.display = popup.style.display === 'flex' ? 'none' : 'flex';
      }, 500);
    }, { passive: false });
    btn.addEventListener('touchend', function () { clearTimeout(longPress); });
    btn.addEventListener('touchmove', function () { clearTimeout(longPress); });
    btn.addEventListener('contextmenu', function (e) {
      e.preventDefault();
      popup.style.display = popup.style.display === 'flex' ? 'none' : 'flex';
    });

    // 源语言按钮
    srcBtns.forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        setSource(b.getAttribute('id').replace('__ai_tr_src_', ''));
        popup.style.display = 'none';
      });
      b.addEventListener('touchend', function (e) {
        e.stopPropagation();
        e.preventDefault();
        setSource(b.getAttribute('id').replace('__ai_tr_src_', ''));
        popup.style.display = 'none';
      });
    });

    // 目标语言按钮
    tgtBtns.forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        setTarget(b.getAttribute('id').replace('__ai_tr_tgt_', ''));
        popup.style.display = 'none';
      });
      b.addEventListener('touchend', function (e) {
        e.stopPropagation();
        e.preventDefault();
        setTarget(b.getAttribute('id').replace('__ai_tr_tgt_', ''));
        popup.style.display = 'none';
      });
    });

    // 点击其他地方关闭弹出
    document.addEventListener('click', function () { popup.style.display = 'none'; });
    document.addEventListener('touchstart', function (e) {
      if (!box.contains(e.target)) popup.style.display = 'none';
    });

    // — 初始化 —
    updateColor();
    if (on) {
      startObserving(sourceLang, targetLang);
      setTimeout(function () { translatePage(sourceLang, targetLang); }, 300);
    }

    // — 移动端响应式 —
    function resize() {
      if (window.innerWidth < 480) {
        box.style.bottom = '16px';
        box.style.right = '12px';
        box.style.gap = '6px';
      }
    }
    window.addEventListener('resize', resize);
    resize();

    // 暴露外部 API
    window.__ai_tr = { enable: enable, disable: disable, setSource: setSource, setTarget: setTarget };
  }

  // ═══════════════════════════════════════════════════════
  // 启动
  // ═══════════════════════════════════════════════════════
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', createUI);
  } else {
    createUI();
  }
})();
