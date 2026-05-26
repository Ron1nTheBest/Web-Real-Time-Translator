# Vercel 入口 — 导入 Flask 应用
import sys, os
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import app as application
# Vercel 用 application 变量名
app = application
