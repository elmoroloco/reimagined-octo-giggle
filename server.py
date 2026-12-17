#!/usr/bin/env python3
"""
Servidor local sin dependencias externas (solo librería estándar de Python 3) para TutorIA.
- Sirve la Web/PWA de PC y móvil en http://0.0.0.0:8080 (sin permisos de administrador).
- Incluye /api/ai-proxy para evitar cualquier bloqueo CORS con Kilo Code si algún navegador lo restringe.
- Incluye /api/lan-room/<CODIGO> para compartir pantalla y sincronizar el Tutor IA por Wi-Fi local.
"""

import json
import os
import socket
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

WEB_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web")
PORT = int(os.environ.get("PORT", "8080"))

ROOMS_LOCK = threading.Lock()
LAN_ROOMS = {}  # code -> {"seq": int, "frame": str, "frameSender": str, "events": list, "updated": float}


def get_lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


def cleanup_old_rooms():
    now = time.time()
    with ROOMS_LOCK:
        expired = [k for k, v in LAN_ROOMS.items() if now - v["updated"] > 3600]
        for k in expired:
            del LAN_ROOMS[k]


class TutorHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=WEB_DIR, **kwargs)

    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()

    def _send_json(self, status_code, data):
        raw = json.dumps(data).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _read_json_body(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/server-info":
            ip = get_lan_ip()
            return self._send_json(200, {
                "ok": True,
                "lanIp": ip,
                "port": PORT,
                "lanUrl": f"http://{ip}:{PORT}"
            })

        if parsed.path.startswith("/api/lan-room/"):
            cleanup_old_rooms()
            code = urllib.parse.unquote(parsed.path.split("/api/lan-room/", 1)[1]).upper()[:12]
            qs = urllib.parse.parse_qs(parsed.query)
            since = int(qs.get("since", ["0"])[0])
            client = qs.get("client", [""])[0]

            with ROOMS_LOCK:
                room = LAN_ROOMS.get(code)
                if not room:
                    return self._send_json(200, {"seq": 0, "frame": None, "events": []})
                events = [
                    ev for ev in room["events"]
                    if ev["seq"] > since and ev["sender"] != client
                ]
                return self._send_json(200, {
                    "seq": room["seq"],
                    "frame": room["frame"],
                    "frameSender": room["frameSender"],
                    "events": events
                })

        return super().do_GET()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)

        if parsed.path.startswith("/api/lan-room/"):
            code = urllib.parse.unquote(parsed.path.split("/api/lan-room/", 1)[1]).upper()[:12]
            body = self._read_json_body()
            sender = str(body.get("sender", ""))
            with ROOMS_LOCK:
                room = LAN_ROOMS.setdefault(code, {
                    "seq": 0,
                    "frame": None,
                    "frameSender": "",
                    "events": [],
                    "updated": time.time()
                })
                room["updated"] = time.time()
                if "frame" in body and body["frame"]:
                    room["frame"] = body["frame"]
                    room["frameSender"] = sender
                if "payload" in body and body["payload"]:
                    room["seq"] += 1
                    room["events"].append({
                        "seq": room["seq"],
                        "sender": sender,
                        "payload": body["payload"]
                    })
                    if len(room["events"]) > 30:
                        room["events"] = room["events"][-30:]
                return self._send_json(200, {"ok": True, "seq": room["seq"]})

        if parsed.path == "/api/ai-proxy":
            body = self._read_json_body()
            target_url = str(body.get("targetUrl", ""))
            # Permitir únicamente gateways de IA válidos (Kilo / OpenRouter / OpenAI compatibles HTTPS)
            if not target_url.startswith("https://"):
                return self._send_json(400, {"error": {"message": "Solo se permiten destinos HTTPS en ai-proxy"}})

            method = str(body.get("method", "GET")).upper()
            headers = dict(body.get("headers") or {})
            headers.setdefault("User-Agent", "TutorIA/1.0")
            payload_obj = body.get("body")
            req_data = json.dumps(payload_obj).encode("utf-8") if payload_obj is not None else None

            req = urllib.request.Request(target_url, data=req_data, headers=headers, method=method)
            try:
                with urllib.request.urlopen(req, timeout=65) as resp:
                    resp_bytes = resp.read()
                    self.send_response(resp.status)
                    self.send_header("Content-Type", "application/json; charset=utf-8")
                    self.send_header("Content-Length", str(len(resp_bytes)))
                    self.end_headers()
                    self.wfile.write(resp_bytes)
                    return
            except urllib.error.HTTPError as e:
                err_body = e.read().decode("utf-8", errors="replace")
                try:
                    return self._send_json(e.code, json.loads(err_body))
                except Exception:
                    return self._send_json(e.code, {"error": {"message": err_body}})
            except Exception as e:
                return self._send_json(502, {"error": {"message": str(e)}})

        return self._send_json(404, {"error": "Ruta no encontrada"})


if __name__ == "__main__":
    lan_ip = get_lan_ip()
    print("=" * 64)
    print("🚀 TutorIA — Servidor Web PC & Pantalla Bidireccional iniciado")
    print(f"🖥️  Abrir en este PC:       http://localhost:{PORT}")
    print(f"📱 Abrir en móvil/Wi-Fi:   http://{lan_ip}:{PORT}")
    print("=" * 64)
    server = ThreadingHTTPServer(("0.0.0.0", PORT), TutorHandler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServidor detenido.")
