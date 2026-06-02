// ================================================================
// AI Translator — 前端脚本
// 功能：流式翻译 · 拍照/上传 OCR · 语言切换 · 复制
// 移动端 + 桌面端通用
// ================================================================

(function () {
    // ── DOM 元素引用 ─────────────────────────────────────
    const inputText    = document.getElementById("inputText");
    const outputBox    = document.getElementById("outputBox");
    const streamContent = document.getElementById("streamContent");
    const placeholder  = document.getElementById("placeholder");
    const cursor       = document.getElementById("cursor");
    const charCount    = document.getElementById("charCount");
    const clearBtn     = document.getElementById("clearBtn");
    const copyBtn      = document.getElementById("copyBtn");
    const copyLabel    = document.getElementById("copyLabel");
    const statusBar    = document.getElementById("statusBar");
    const statusText   = document.getElementById("statusText");
    const ocrBtn       = document.getElementById("ocrBtn");
    const cameraInput  = document.getElementById("cameraInput");
    const galleryInput = document.getElementById("galleryInput");
    const cameraBtn    = document.getElementById("cameraBtn");
    const galleryBtn   = document.getElementById("galleryBtn");
    const cameraSection = document.getElementById("cameraSection");
    const ocrStatus    = document.getElementById("ocrStatus");
    const ocrStatusText = document.getElementById("ocrStatusText");
    const sourceLabel  = document.getElementById("sourceLabel");
    const targetLabel  = document.getElementById("targetLabel");

    // ── 状态 ─────────────────────────────────────────────
    let debounceTimer   = null;
    let abortController = null;
    let fullTranslation = "";
    let sourceLang      = "en";
    let targetLang      = "zh";
    const DEBOUNCE_MS   = 600;

    // ── 语言名称映射 ─────────────────────────────────────
    const langNames = { en: "English", ru: "Русский", zh: "中文" };

    // ============================================================
    // 语言选择器
    // ============================================================

    function setupLangTabs(tabContainerId, isSource) {
        const container = document.getElementById(tabContainerId);
        if (!container) return;

        container.addEventListener("click", function (e) {
            const tab = e.target.closest(".lang-tab");
            if (!tab) return;

            // 更新选中状态
            container.querySelectorAll(".lang-tab").forEach((t) => t.classList.remove("active"));
            tab.classList.add("active");

            const newLang = tab.dataset.lang;

            if (isSource) {
                sourceLang = newLang;
                sourceLabel.textContent = langNames[newLang];
            } else {
                targetLang = newLang;
                targetLabel.textContent = langNames[newLang];
            }

            // 如果已有文本，用新语言重新翻译
            const text = inputText.value.trim();
            if (text) {
                doTranslate(text);
            }
        });
    }

    // 初始化语言选择器
    setupLangTabs("sourceLangTabs", true);
    setupLangTabs("targetLangTabs", false);

    // ============================================================
    // 拍照 / 上传图片 → 浏览器端 OCR（Tesseract.js）
    // 不需要后端安装任何东西，手机上也能直接用
    // ============================================================

    // Tesseract OCR 语言映射
    const ocrLangMap = {
        en: "eng",
        ru: "rus",
        zh: "chi_sim",
    };

    // ── 旧的相机按钮（顶栏，桌面端用） ──
    if (ocrBtn) {
        ocrBtn.addEventListener("click", function () {
            cameraInput.click();
        });
    }

    // ── 新相机按钮（移动端主界面） ──
    if (cameraBtn) {
        cameraBtn.addEventListener("click", function () {
            cameraInput.click();
        });
    }

    if (galleryBtn) {
        galleryBtn.addEventListener("click", function () {
            galleryInput.click();
        });
    }

    // ── 图片 OCR 处理（共用） ──
    async function handleImageOCR(file) {
        if (!file) return;

        showOCRStatus("正在识别文字...（首次加载语言包约 30 秒）", "");

        try {
            const ocrLang = ocrLangMap[sourceLang] || "eng";

            const { data } = await Tesseract.recognize(file, ocrLang, {
                logger: (info) => {
                    if (info.status === "recognizing text") {
                        const pct = Math.round((info.progress || 0) * 100);
                        showOCRStatus("正在识别文字... " + pct + "%", "");
                    }
                },
            });

            const text = data.text.trim();

            if (!text) {
                showOCRStatus("未能识别到文字，请确保图片清晰", "error");
                return;
            }

            // 识别成功 → 填入文本框 → 自动翻译
            inputText.value = text;
            inputText.dispatchEvent(new Event("input"));
            showOCRStatus("识别完成 ✓", "");
            hideOCRStatus(2500);

            // 滚动到翻译结果
            const outputSection = document.querySelector(".output-section");
            if (outputSection) {
                outputSection.scrollIntoView({ behavior: "smooth", block: "start" });
            }

            // 自动触发翻译
            doTranslate(text);
        } catch (err) {
            console.error("OCR error:", err);
            showOCRStatus("OCR 识别失败，请重试", "error");
        }
    }

    cameraInput.addEventListener("change", function () {
        handleImageOCR(this.files[0]);
        this.value = "";
    });

    galleryInput.addEventListener("change", function () {
        handleImageOCR(this.files[0]);
        this.value = "";
    });

    // ── 剪贴板粘贴图片（桌面端 Win+Shift+S → Ctrl+V） ──
    document.addEventListener("paste", function (e) {
        const items = e.clipboardData && e.clipboardData.items;
        if (!items) return;

        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            if (item.type.indexOf("image") !== -1) {
                e.preventDefault();
                const blob = item.getAsFile();
                // 滚动到顶部让用户看到翻译
                window.scrollTo({ top: 0, behavior: "smooth" });
                handleImageOCR(blob);
                return;
            }
        }
        // 如果粘贴的是文本，允许正常粘贴到 textarea
    });

    // ── 移动端：打开页面自动触发相机 ──
    function isMobile() {
        return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    }

    function autoOpenCamera() {
        if (isMobile()) {
            setTimeout(function () {
                cameraInput.click();
            }, 600);
        }
    }

    // 页面加载后自动打开相机
    autoOpenCamera();

    function showOCRStatus(msg, type) {
        ocrStatus.style.display = "block";
        ocrStatus.className = "ocr-status" + (type ? " " + type : "");
        ocrStatusText.textContent = msg;
    }

    function hideOCRStatus(delay) {
        setTimeout(() => {
            ocrStatus.style.display = "none";
        }, delay);
    }

    // ============================================================
    // 输入框事件
    // ============================================================

    // 字数统计 + 清空按钮状态
    inputText.addEventListener("input", function () {
        const len = this.value.length;
        charCount.textContent = len + " / 5000";
        clearBtn.disabled = len === 0;
    });

    // 自动翻译（防抖）
    inputText.addEventListener("input", function () {
        clearTimeout(debounceTimer);
        const text = this.value.trim();

        if (!text) {
            cancelTranslation();
            resetOutput();
            return;
        }

        debounceTimer = setTimeout(() => {
            doTranslate(text);
        }, DEBOUNCE_MS);
    });

    // ── 清空 ────────────────────────────────────────────
    clearBtn.addEventListener("click", function () {
        cancelTranslation();
        inputText.value = "";
        charCount.textContent = "0 / 5000";
        clearBtn.disabled = true;
        resetOutput();
        hideOCRStatus(0);
    });

    // ── 复制翻译结果 ────────────────────────────────────
    copyBtn.addEventListener("click", function () {
        if (!fullTranslation) return;
        copyToClipboard(fullTranslation);
    });

    function copyToClipboard(text) {
        navigator.clipboard.writeText(text)
        .then(() => showCopyFeedback())
        .catch(() => {
            // 降级方案：传统 execCommand
            const ta = document.createElement("textarea");
            ta.value = text;
            ta.style.cssText = "position:fixed;left:-9999px;top:-9999px";
            document.body.appendChild(ta);
            ta.select();
            document.execCommand("copy");
            document.body.removeChild(ta);
            showCopyFeedback();
        });
    }

    function showCopyFeedback() {
        copyLabel.textContent = "已复制!";
        copyBtn.classList.add("copied");
        setTimeout(() => {
            copyLabel.textContent = "复制";
            copyBtn.classList.remove("copied");
        }, 2000);
    }

    // ============================================================
    // 流式翻译核心
    // ============================================================

    async function doTranslate(text) {
        if (!text.trim()) return;

        cancelTranslation();
        resetOutput();
        setStatus("translating", "正在翻译...");

        abortController = new AbortController();

        try {
            const resp = await fetch("/translate", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    text: text,
                    source_lang: sourceLang,
                    target_lang: targetLang,
                }),
                signal: abortController.signal,
            });

            if (!resp.ok) {
                throw new Error("HTTP " + resp.status);
            }

            // ── 读取 SSE 流 ──────────────────────────────
            const reader = resp.body.getReader();
            const decoder = new TextDecoder();
            let buffer = "";

            while (true) {
                const { done, value } = await reader.read();
                if (done) break;

                buffer += decoder.decode(value, { stream: true });
                const lines = buffer.split("\n");
                buffer = lines.pop() || "";

                for (const line of lines) {
                    if (!line.startsWith("data: ")) continue;
                    const jsonStr = line.slice(6);
                    try {
                        const data = JSON.parse(jsonStr);
                        if (data.error) {
                            showError(data.error);
                            return;
                        }
                        if (data.content) {
                            appendContent(data.content);
                        }
                        if (data.done) {
                            finishTranslation();
                        }
                    } catch (_) {
                        // JSON 解析失败（chunk 被截断），等待下一个
                    }
                }
            }

            // 流结束时如果还没收到 done 信号，也完成翻译
            if (fullTranslation && abortController) {
                finishTranslation();
            }
        } catch (err) {
            if (err.name !== "AbortError") {
                showError("网络或服务器错误，请稍后重试");
            }
        }
    }

    function appendContent(chunk) {
        if (placeholder) {
            placeholder.style.display = "none";
        }
        fullTranslation += chunk;
        streamContent.textContent = fullTranslation;
        outputBox.scrollTop = outputBox.scrollHeight;
    }

    function finishTranslation() {
        cursor.classList.remove("active");
        setStatus("done", "翻译完成");
        copyBtn.disabled = false;
        abortController = null;
    }

    function showError(msg) {
        cursor.classList.remove("active");
        streamContent.innerHTML =
            '<span class="error-text">' + escapeHtml(msg) + "</span>";
        setStatus("error", "出错了");
        copyBtn.disabled = true;
        abortController = null;
    }

    function resetOutput() {
        fullTranslation = "";
        streamContent.textContent = "";
        streamContent.innerHTML = "";
        if (placeholder) {
            placeholder.style.display = "";
        }
        cursor.classList.add("active");
        copyBtn.disabled = true;
        setStatus("idle", "就绪");
    }

    function cancelTranslation() {
        if (abortController) {
            abortController.abort();
            abortController = null;
        }
    }

    function setStatus(state, text) {
        statusBar.className = "status-bar " + state;
        statusText.textContent = text;
    }

    function escapeHtml(str) {
        const div = document.createElement("div");
        div.textContent = str;
        return div.innerHTML;
    }

    // ============================================================
    // PWA：iOS Safari 状态栏适配
    // ============================================================
    if (window.matchMedia("(display-mode: standalone)").matches) {
        document.documentElement.classList.add("pwa-standalone");
    }
})();
