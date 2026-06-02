# AI Translator — 智能翻译助手

实时 AI 翻译工具，支持文本翻译、OCR 拍照翻译、页面自动翻译。PWA 可安装，移动端适配。

## 功能

- **文本翻译** — 输入文本，流式 SSE 实时输出翻译结果（中 ↔ 英 ↔ 俄）
- **OCR 拍照翻译** — 拍照或上传图片，Tesseract.js 浏览器端 OCR 识别后自动翻译
- **页面自动翻译** — 注入脚本，在任意网页右下角显示悬浮按钮，自动翻译页面文字
- **屏幕截图翻译**（桌面版）— Ctrl+Shift+A 框选屏幕区域，OCR + 翻译在浮动窗口显示
- **PWA** — 可添加到手机主屏幕，离线缓存支持
- **iOS 快捷指令** — 选中文字一键翻译，无需打开 App

## 快速开始

```bash
# 1. 安装依赖
pip install flask openai python-dotenv

# 2. 配置 API Key
cp .env.example .env
# 编辑 .env，填入 DeepSeek API Key

# 3. 启动
python app.py
# 打开 http://127.0.0.1:5000
```

## 项目结构

```
├── app.py              # Flask 后端（翻译 / OCR / 快捷指令 API）
├── templates/
│   └── index.html      # PWA 前端页面
├── static/
│   ├── page-translator.js      # 页面翻译注入脚本（书签栏用）
│   ├── ai-translator.user.js   # Userscripts 扩展脚本（iOS Safari 自动注入）
│   ├── script.js               # PWA 主逻辑
│   ├── style.css               # 样式
│   ├── sw.js                   # Service Worker（离线缓存）
│   └── manifest.json           # PWA 清单
├── .env.example        # 环境变量模板
└── requirements.txt    # Python 依赖
```

## API

| 接口 | 方法 | 说明 |
|------|------|------|
| `/api/translate` | POST | 非流式翻译（返回 JSON） |
| `/translate` | POST | 流式翻译（SSE） |
| `/ocr` | POST | 图片 OCR 识别 |
| `/api/shortcut` | GET | iOS 快捷指令接口 |

### 请求示例

```json
POST /api/translate
{
  "text": "Hello world",
  "source_lang": "en",
  "target_lang": "zh"
}

// Response
{
  "translation": "你好世界",
  "source_lang": "en",
  "target_lang": "zh"
}
```

## 页面翻译器用法

### 桌面端（书签栏）

新建书签，URL 粘贴：

```
javascript:(function(){var u='https://你的域名';var d=document;var s=d.createElement('script');s.src=u+'/static/page-translator.js';d.head.appendChild(s);})()
```

### iOS Safari（自动注入）

1. App Store 下载 Userscripts 扩展
2. 将 `static/ai-translator.user.js` 放入 Userscripts 文件夹
3. Safari → 设置 → 扩展 → Userscripts → 允许

## 桌面版（Electron）

另见 [ai-translator-desktop](../ai-translator-desktop) 项目，支持系统级全局快捷键屏幕翻译。

## License

MIT
