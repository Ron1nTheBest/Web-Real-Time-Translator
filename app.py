import os
import json
from flask import Flask, request, Response, render_template, send_from_directory
from openai import OpenAI
from dotenv import load_dotenv

load_dotenv()

app = Flask(__name__)
app.config["SECRET_KEY"] = os.urandom(24).hex()

# ── CORS 支持（页面翻译器跨域注入需要）─────────────────
@app.after_request
def add_cors(response):
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type"
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    return response

# ── 语言映射表 ────────────────────────────────────────────
# 语言代码 → 中文名 + Tesseract OCR 代码
LANG_INFO = {
    "en": {"name": "English",      "ocr": "eng"},
    "ru": {"name": "Russian",      "ocr": "rus"},
    "zh": {"name": "Chinese",      "ocr": "chi_sim"},
}


def get_client():
    """根据 .env 中的 API_PROVIDER 返回对应的 AI 客户端"""
    provider = os.getenv("API_PROVIDER", "deepseek").lower()
    if provider == "openai":
        return OpenAI(
            api_key=os.getenv("OPENAI_API_KEY", ""),
            base_url=os.getenv("OPENAI_BASE_URL", "https://api.openai.com/v1"),
        ), os.getenv("OPENAI_MODEL", "gpt-4o-mini")
    else:
        return OpenAI(
            api_key=os.getenv("DEEPSEEK_API_KEY", ""),
            base_url=os.getenv("DEEPSEEK_BASE_URL", "https://api.deepseek.com"),
        ), os.getenv("DEEPSEEK_MODEL", "deepseek-chat")


# ── PWA 静态资源 ────────────────────────────────────────────

@app.route("/manifest.json")
def manifest():
    """PWA 清单文件 — 让手机可以"添加到主屏幕" """
    return send_from_directory("static", "manifest.json")


@app.route("/sw.js")
def service_worker():
    """Service Worker — 离线缓存支持"""
    return send_from_directory("static", "sw.js")


# ── 页面路由 ────────────────────────────────────────────────

@app.route("/")
def index():
    return render_template("index.html")


@app.route("/shortcut")
def shortcut_page():
    """快捷指令下载页面"""
    return send_from_directory("static", "shortcut.html")


# ── OCR 接口 ─────────────────────────────────────────────────
# 手机端拍照 / PC 端上传图片 → Tesseract 识别文字

@app.route("/ocr", methods=["POST"])
def ocr():
    """图片 OCR 识别接口"""
    if "image" not in request.files:
        return {"error": "请上传图片"}, 400

    file = request.files["image"]
    source_lang = request.form.get("lang", "en")  # 源语言代码

    try:
        from PIL import Image
        import pytesseract

        # 检查是否配置了 Tesseract 路径
        tesseract_path = os.getenv("TESSERACT_PATH", "")
        if tesseract_path:
            pytesseract.pytesseract.tesseract_cmd = tesseract_path

        img = Image.open(file.stream)
        ocr_lang = LANG_INFO.get(source_lang, LANG_INFO["en"])["ocr"]
        text = pytesseract.image_to_string(img, lang=ocr_lang).strip()

        if not text:
            return {"error": "未能识别到文字，请确保图片包含清晰文字"}, 400

        return {"text": text, "lang": source_lang}

    except Exception as e:
        error_msg = str(e)
        if "tesseract" in error_msg.lower() or "Tesseract" in error_msg:
            error_msg = (
                "Tesseract OCR 未安装。"
                "Windows: https://github.com/UB-Mannheim/tesseract/wiki "
                "Mac: brew install tesseract "
                "Linux: sudo apt install tesseract-ocr"
            )
        return {"error": error_msg}, 500


# ── 流式翻译接口 ─────────────────────────────────────────────

@app.route("/translate", methods=["POST"])
def translate():
    """AI 翻译接口（Server-Sent Events 流式输出）"""
    data = request.get_json()
    text = data.get("text", "").strip()
    source_lang = data.get("source_lang", "en")
    target_lang = data.get("target_lang", "zh")

    if not text:
        return Response(
            "data: " + json.dumps({"error": "请输入文本"}, ensure_ascii=False) + "\n\n",
            mimetype="text/event-stream",
        )

    source_name = LANG_INFO.get(source_lang, LANG_INFO["en"])["name"]
    target_name = LANG_INFO.get(target_lang, LANG_INFO["zh"])["name"]

    client, model = get_client()

    def generate():
        try:
            stream = client.chat.completions.create(
                model=model,
                messages=[
                    {
                        "role": "system",
                        "content": (
                            f"You are a professional translator. "
                            f"Translate the following text from {source_name} to {target_name}. "
                            f"Output ONLY the translation, no explanations. "
                            f"Keep the tone and style of the original."
                        ),
                    },
                    {"role": "user", "content": text},
                ],
                stream=True,
                temperature=0.3,
            )

            for chunk in stream:
                delta = chunk.choices[0].delta
                if delta.content:
                    yield f"data: {json.dumps({'content': delta.content}, ensure_ascii=False)}\n\n"

            yield "data: " + json.dumps({"done": True}, ensure_ascii=False) + "\n\n"

        except Exception as e:
            error_msg = str(e)
            if "api_key" in error_msg.lower() or "authentication" in error_msg.lower():
                error_msg = "API Key 配置错误，请检查 .env 文件"
            elif "rate_limit" in error_msg.lower():
                error_msg = "API 调用频率过高，请稍后再试"
            yield f"data: {json.dumps({'error': error_msg}, ensure_ascii=False)}\n\n"

    return Response(generate(), mimetype="text/event-stream")


# ── 快捷指令专用接口（非流式，返回完整 JSON） ─────────────────

@app.route("/api/translate", methods=["POST"])
def api_translate():
    """
    iOS 快捷指令专用接口
    接收文本 → 调用 AI 翻译 → 一次性返回完整结果（非流式）
    快捷指令无法处理 SSE 流，所以需要这个普通 JSON 接口
    """
    data = request.get_json()
    text = data.get("text", "").strip()
    source_lang = data.get("source_lang", "en")
    target_lang = data.get("target_lang", "zh")

    if not text:
        return {"error": "请输入文本"}, 400

    source_name = LANG_INFO.get(source_lang, LANG_INFO["en"])["name"]
    target_name = LANG_INFO.get(target_lang, LANG_INFO["zh"])["name"]

    client, model = get_client()

    try:
        resp = client.chat.completions.create(
            model=model,
            messages=[
                {
                    "role": "system",
                    "content": (
                        f"You are a professional translator. "
                        f"Translate the following text from {source_name} to {target_name}. "
                        f"Output ONLY the translation, no explanations."
                    ),
                },
                {"role": "user", "content": text},
            ],
            temperature=0.3,
            max_tokens=2048,
        )
        result = resp.choices[0].message.content.strip()
        return {"translation": result, "source_lang": source_lang, "target_lang": target_lang}

    except Exception as e:
        error_msg = str(e)
        if "api_key" in error_msg.lower() or "authentication" in error_msg.lower():
            error_msg = "API Key 配置错误"
        return {"error": error_msg}, 500


# ── 快捷指令 GET 接口（更兼容，POST 有时在快捷指令里不稳定） ──

@app.route("/api/shortcut", methods=["GET"])
def api_shortcut():
    """
    快捷指令专用 GET 接口
    URL 示例: /api/shortcut?text=hello&from=en&to=zh
    用查询参数传数据，快捷指令处理 GET 比 POST 更稳
    """
    text = request.args.get("text", "").strip()
    source_lang = request.args.get("from", "en")
    target_lang = request.args.get("to", "zh")

    if not text:
        return {"translation": "未识别到文字", "source_lang": source_lang, "target_lang": target_lang}

    source_name = LANG_INFO.get(source_lang, LANG_INFO["en"])["name"]
    target_name = LANG_INFO.get(target_lang, LANG_INFO["zh"])["name"]

    client, model = get_client()

    try:
        resp = client.chat.completions.create(
            model=model,
            messages=[
                {
                    "role": "system",
                    "content": (
                        f"You are a professional translator. "
                        f"Translate the following text from {source_name} to {target_name}. "
                        f"Output ONLY the translation, no explanations."
                    ),
                },
                {"role": "user", "content": text},
            ],
            temperature=0.3,
            max_tokens=2048,
        )
        result = resp.choices[0].message.content.strip()
        return {"translation": result, "source_lang": source_lang, "target_lang": target_lang}

    except Exception as e:
        error_msg = str(e)
        if "api_key" in error_msg.lower() or "authentication" in error_msg.lower():
            error_msg = "API Key 配置错误"
        return {"translation": error_msg}


# ── 启动 ─────────────────────────────────────────────────────

if __name__ == "__main__":
    port = int(os.getenv("BACKEND_PORT", "5000"))
    app.run(debug=True, host="0.0.0.0", port=port)
