// ================================================================
// Service Worker — 网络优先策略，离线时回退缓存
// ================================================================

const CACHE_NAME = "ai-translator-v2";  // v2 让旧缓存失效

// 安装时跳过预缓存（改为运行时网络优先）
self.addEventListener("install", () => {
    self.skipWaiting();
});

// 激活时清理所有旧版本缓存
self.addEventListener("activate", (event) => {
    event.waitUntil(
        caches.keys().then((keys) =>
            Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
        )
    );
    self.clients.claim();
});

// 请求拦截：网络优先 → 网络失败时回退缓存
self.addEventListener("fetch", (event) => {
    if (event.request.method !== "GET") return;

    // 不缓存 API（翻译、OCR）
    const url = event.request.url;
    const isAPI = url.includes("/translate") || url.includes("/ocr");

    if (isAPI) {
        // API 请求：只用网络，不缓存
        return;
    }

    event.respondWith(
        fetch(event.request)
            .then((response) => {
                // 网络成功 → 更新缓存
                if (response && response.status === 200) {
                    const clone = response.clone();
                    caches.open(CACHE_NAME).then((cache) => {
                        cache.put(event.request, clone);
                    });
                }
                return response;
            })
            .catch(() => {
                // 网络失败 → 尝试缓存
                return caches.match(event.request);
            })
    );
});
