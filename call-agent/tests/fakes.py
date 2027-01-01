"""Local stand-ins for Google's voice service and for Meta, so a full call can run without either."""

import asyncio
import base64
import json
import math
import struct

from aiohttp import web


def tone(rate: int, seconds: float, hz: int = 440) -> bytes:
    return b"".join(
        struct.pack("<h", int(9000 * math.sin(2 * math.pi * hz * i / rate))) for i in range(int(rate * seconds))
    )


def loudness(pcm: bytes) -> float:
    samples = struct.unpack(f"<{len(pcm) // 2}h", pcm)
    return sum(abs(s) for s in samples) / max(len(samples), 1)


class FakeGoogle:
    """Greets, hears the caller, saves an enquiry, says goodbye and hangs up."""

    def __init__(self, hang_up=True, refuse=False, greeting_seconds=0.6):
        self.hang_up, self.refuse, self.greeting_seconds = hang_up, refuse, greeting_seconds
        self.setup, self.heard, self.tool_replies = {}, 0.0, []

    async def handler(self, request):
        ws = web.WebSocketResponse()
        await ws.prepare(request)
        if self.refuse:
            await ws.close(code=1008, message=b"API key not valid. Please pass a valid API key.")
            return ws
        asked = False

        async def say(text, seconds):
            audio = tone(24000, seconds)
            for i in range(0, len(audio), 9600):
                blob = {"mimeType": "audio/pcm;rate=24000", "data": base64.b64encode(audio[i : i + 9600]).decode()}
                await ws.send_json({"serverContent": {"modelTurn": {"parts": [{"inlineData": blob}]}}})
            await ws.send_json({"serverContent": {"outputTranscription": {"text": text}}})
            await ws.send_json({"serverContent": {"generationComplete": True}})
            await ws.send_json({"serverContent": {"turnComplete": True}})

        async for raw in ws:
            message = json.loads(raw.data)
            if "setup" in message:
                self.setup = message["setup"]
                await ws.send_json({"setupComplete": {}})
            elif "client_content" in message:
                await say("Jay Shree Krishna! Boliye ji?", self.greeting_seconds)
            elif "realtime_input" in message:
                audio = message["realtime_input"].get("audio")
                if not audio:
                    continue
                pcm = base64.urlsafe_b64decode(audio["data"])
                if loudness(pcm) > 1000:
                    self.heard += len(pcm) / 32000
                if self.heard > 0.5 and not asked:
                    asked = True
                    if self.greeting_seconds > 2:  # the caller is talking over the greeting
                        await ws.send_json({"serverContent": {"interrupted": True}})
                    await ws.send_json({"serverContent": {"inputTranscription": {"text": "Sau jhumka chahiye Mumbai mein"}}})
                    args = {
                        "reason": "new_enquiry",
                        "summary": "Wants 100 jhumkas in Mumbai.",
                        "items": "Jhumka",
                        "quantity": "100",
                        "city": "Mumbai",
                        "not_a_field": "x",
                    }
                    await ws.send_json({"toolCall": {"functionCalls": [{"id": "1", "name": "save_call_details", "args": args}]}})
            elif "tool_response" in message:
                names = [r["name"] for r in message["tool_response"]["functionResponses"]]
                self.tool_replies += names
                if "save_call_details" in names:
                    await say("Team aapko call karegi. Dhanyavaad ji!", 0.6)
                    if self.hang_up:
                        await ws.send_json({"toolCall": {"functionCalls": [{"id": "2", "name": "end_call", "args": {}}]}})
        return ws


class FakeMeta:
    """Records what the server asks Meta to do."""

    def __init__(self, refuse_messages=False):
        self.refuse_messages = refuse_messages
        self.requests, self.accepted = [], asyncio.Event()

    async def handler(self, request):
        body = await request.json()
        self.requests.append((request.path.rsplit("/", 1)[-1], body, request.headers.get("Authorization")))
        if body.get("action") == "accept":
            self.accepted.set()
        if self.refuse_messages and request.path.endswith("/messages"):
            return web.json_response({"error": {"message": "Re-engagement message", "code": 131047}}, status=400)
        return web.json_response({"success": True})

    def sent(self, kind):
        return [body for path, body, _ in self.requests if path == kind]

    def actions(self):
        return [body.get("action") for body in self.sent("calls")]


async def serve(handler):
    app = web.Application()
    app.router.add_route("*", "/{tail:.*}", handler)
    runner = web.AppRunner(app, shutdown_timeout=0.1)
    await runner.setup()
    site = web.TCPSite(runner, "127.0.0.1", 0)
    await site.start()
    return runner, site._server.sockets[0].getsockname()[1]


