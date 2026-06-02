// ==UserScript==
// @name         AI Page Translator
// @namespace    ai-translator
// @version      1.1
// @description  右下角悬浮按钮，一键翻译页面文字（中英俄互译），自动识别动态内容
// @author       AI Translator
// @match        *://*/*
// @run-at       document_end
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  if (window.__AI_TR_LOADED) return;
  window.__AI_TR_LOADED = true;

  // ═══════════════════════════════════════════════════════════
  // ★ 翻译器公网地址 — 如果换了域名，改这一行就行
  // ═══════════════════════════════════════════════════════════
  var API_BASE = 'https://ron-translator.serveousercontent.com';

  var TRANSLATE_URL = API_BASE + '/api/translate';
  var DEBOUNCE_MS = 500;
  var CONCURRENCY = 3;

  // ── 语言检测 ──────────────────────────────────────────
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

  // ── 翻译缓存 ──────────────────────────────────────────
  var translateCache = new Map();

  // ── DOM 工具 ──────────────────────────────────────────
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
      if (el.hasAttribute('data-original')) return true;
      if (el.getAttribute('contenteditable') === 'true') return true;
      if (el.id && el.id.indexOf('__ai_tr_') === 0) return true;
      el = el.parentElement;
    }
    return false;
  }

  function isNodeVisible(node) {
    var el = node.nodeType === 3 ? node.parentElement : node;
    if (!el || !el.offsetParent && el.offsetWidth === 0 && el.offsetHeight === 0) {
      var rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
      if (!rect || (rect.width === 0 && rect.height === 0)) return false;
    }
    if (el.nodeType === 1 && window.getComputedStyle) {
      var cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      if (parseFloat(cs.opacity) === 0) return false;
    }
    return true;
  }

  function isMeaningful(text) {
    if (!text || text.trim().length < 2) return false;
    return /[^\s\d\p{P}\p{S}]{2,}/u.test(text.trim());
  }

  function collectTextNodes(root) {
    root = root || document.body;
    var nodes = [];
    var walker = document.createTreeWalker(root, 4, null, false);
    var n;
    while ((n = walker.nextNode())) {
      if (ancestorSkip(n)) continue;
      if (!isNodeVisible(n)) continue;
      if (!isMeaningful(n.textContent)) continue;
      if (n.parentElement && n.parentElement.hasAttribute('data-original')) continue;
      nodes.push(n);
    }
    return nodes;
  }

  // ── API 调用 ──────────────────────────────────────────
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

  // ── 替换 / 恢复 文本 ─────────────────────────────────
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
    for (var i = nodes.length - 1; i >= 0; i--) {
      restoreNode(nodes[i]);
    }
  }

  // ── 批量翻译（去重 + 并发）─��─────────────────────────
  var translateTaskId = 0;

  function translatePage(sourceLang, targetLang) {
    var taskId = ++translateTaskId;
    var nodes = collectTextNodes();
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
        if (taskId !== translateTaskId) return;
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

    for (var w = 0; w < CONCURRENCY; w++) next();
  }

  // ── MutationObserver + 防抖 ───────────────────────────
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

  // ── UI ────────────────────────────────────────────────
  var STORE_KEY = '__ai_tr_on';
  var LANG_KEY = '__ai_tr_tgt';
  var SRC_KEY  = '__ai_tr_src';

  function createUI() {
    var box = document.createElement('div');
    box.id = '__ai_tr_box';
    box.style.cssText =
      'position:fixed;bottom:24px;right:24px;z-index:2147483646;' +
      'display:flex;flex-direction:column;align-items:flex-end;gap:8px;';
    box.innerHTML =
      '<div id="__ai_tr_popup" style="display:none;flex-direction:column;gap:6px;' +
      'background:#1e1e2e;color:#cdd6f4;border-radius:10px;padding:10px 12px;' +
      'box-shadow:0 4px 24px rgba(0,0,0,.45);font:13px -apple-system,BlinkMacSystemFont,sans-serif;min-width:180px;">' +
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
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"' +
      'style="width:22px;height:22px;pointer-events:none;">' +
      '<path d="M5 8l3-3 3 3M11 5H5"/><path d="M12 22l-3-3-3 3"/><path d="M20 22l-4-4-4 4"/>' +
      '<path d="M22 16l-3-3-3 3"/></svg></button>';

    document.body.appendChild(box);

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

    var on = localStorage.getItem(STORE_KEY) === '1';
    var sourceLang = localStorage.getItem(SRC_KEY) || 'auto';
    var targetLang = localStorage.getItem(LANG_KEY) || 'zh';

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
      if (sourceLang !== 'auto' && sourceLang === targetLang) {
        tgtBtns.forEach(function (b) {
          var v = b.getAttribute('id').replace('__ai_tr_tgt_', '');
          if (v === targetLang) { b.style.background = '#eab308'; b.style.borderColor = '#eab308'; }
        });
      }
    }

    function doTranslate() {
      startObserving(sourceLang, targetLang);
      translatePage(sourceLang, targetLang);
    }

    function enable() {
      on = true;
      localStorage.setItem(STORE_KEY, '1');
      updateColor();
      doTranslate();
    }

    function disable() {
      on = false;
      localStorage.setItem(STORE_KEY, '0');
      updateColor();
      stopObserving();
      restoreAll();
    }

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

    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (on) { disable(); } else { enable(); }
    });
    btn.addEventListener('touchend', function (e) {
      e.stopPropagation();
      e.preventDefault();
      if (on) { disable(); } else { enable(); }
    });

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

    document.addEventListener('click', function () { popup.style.display = 'none'; });
    document.addEventListener('touchstart', function (e) {
      if (!box.contains(e.target)) popup.style.display = 'none';
    });

    updateColor();
    if (on) {
      startObserving(sourceLang, targetLang);
      setTimeout(function () { translatePage(sourceLang, targetLang); }, 300);
    }

    function resize() {
      if (window.innerWidth < 480) {
        box.style.bottom = '16px';
        box.style.right = '12px';
        box.style.gap = '6px';
      }
    }
    window.addEventListener('resize', resize);
    resize();

    window.__ai_tr = { enable: enable, disable: disable, setSource: setSource, setTarget: setTarget };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', createUI);
  } else {
    createUI();
  }
})();
