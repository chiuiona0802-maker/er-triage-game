"""
本機伺服器（不快取版）

用法（在這個資料夾執行）：
  python3 serve.py          只有這台電腦能打開 http://localhost:8000/
  python3 serve.py 8001     改用其他埠號
  python3 serve.py --lan    同一個 Wi-Fi 的其他電腦也能打開（會顯示網址）

和 python3 -m http.server 一樣，只是會叫瀏覽器「不要快取」，
這樣改完程式或設定檔，重新整理就一定是最新的。

⚠️ --lan 時，同一個 Wi-Fi 的人都打得開，也看得到 config/ 裡的答案，
   比賽時不要用 --lan。
"""

import http.server
import socket
import sys

args = sys.argv[1:]
LAN = "--lan" in args
numbers = [a for a in args if a.isdigit()]
PORT = int(numbers[0]) if numbers else 8000


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".json": "application/json",
    }

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


def lan_ip():
    """找這台電腦在區域網路上的 IP（不會真的連到外面）"""
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except OSError:
        return "（找不到，請到系統設定的 Wi-Fi 查看 IP）"


if __name__ == "__main__":
    host = "0.0.0.0" if LAN else "127.0.0.1"
    try:
        server = http.server.ThreadingHTTPServer((host, PORT), NoCacheHandler)
    except OSError:
        print(f"埠號 {PORT} 已經被使用了：可能已經有一個伺服器在跑（直接用 Chrome 打開 http://localhost:{PORT}/ 試試），")
        print(f"或改用其他埠號，例如：python3 serve.py 8001")
        sys.exit(1)
    with server:
        print(f"奪命急診室：請用 Chrome 打開 http://localhost:{PORT}/  （按 Ctrl+C 結束）")
        if LAN:
            print(f"同一個 Wi-Fi 的其他電腦請打開：http://{lan_ip()}:{PORT}/")
            print("⚠️ 同一個 Wi-Fi 的人都看得到 config/ 裡的答案，比賽時不要用 --lan")
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("\n伺服器已關閉")
