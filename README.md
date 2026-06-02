# AI Translator

Real-time AI translation tool with text translation, OCR photo translation, and page auto-translation. Installable PWA with mobile support.

## Features

- **Text Translation** — Input text, streaming SSE output (Chinese ↔ English ↔ Russian)
- **OCR Photo Translation** — Take a photo or upload an image; Tesseract.js OCR then auto-translate
- **Page Auto-Translator** — Inject a floating button on any webpage to translate page content
- **Screen Area Translate** (Desktop) — `Ctrl+Shift+A` to select a screen region, OCR + translate in a floating window
- **PWA** — Add to phone home screen with offline cache support
- **iOS Shortcut** — One-tap translate selected text, no app needed

## Quick Start

```bash
# 1. Install dependencies
pip install flask openai python-dotenv

# 2. Configure API key
cp .env.example .env
# Edit .env and add your DeepSeek API key (https://platform.deepseek.com)

# 3. Run
python app.py
# Open http://127.0.0.1:5000
```

## Project Structure

```
├── app.py                  # Flask backend (translation / OCR / shortcut APIs)
├── templates/
│   └── index.html          # PWA frontend
├── static/
│   ├── page-translator.js  # Page translation injection script (bookmarklet)
│   ├── ai-translator.user.js   # Userscripts extension script (iOS Safari auto-inject)
│   ├── script.js           # PWA core logic
│   ├── style.css           # Styles
│   ├── sw.js               # Service Worker (offline cache)
│   └── manifest.json       # PWA manifest
├── .env.example            # Environment variable template
└── requirements.txt        # Python dependencies
```

## API

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/translate` | POST | Non-streaming translation (JSON) |
| `/translate` | POST | Streaming translation (SSE) |
| `/ocr` | POST | Image OCR recognition |
| `/api/shortcut` | GET | iOS Shortcut endpoint |

### Example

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

## Page Translator Usage

### Desktop (Bookmarklet)

Create a new bookmark with the URL:

```
javascript:(function(){var u='https://your-domain.com';var d=document;var s=d.createElement('script');s.src=u+'/static/page-translator.js';d.head.appendChild(s);})()
```

### iOS Safari (Auto-inject)

1. Install the **Userscripts** extension from the App Store
2. Copy `static/ai-translator.user.js` into the Userscripts folder
3. Safari → Settings → Extensions → Userscripts → Enable

## Desktop App (Electron)

See the [ai-translator-desktop](../ai-translator-desktop) project for system-wide global hotkey screen translation.

## License

MIT
