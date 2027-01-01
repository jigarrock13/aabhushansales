"""Web server: receives WhatsApp calls, serves the browser test page, keeps the call list."""

import asyncio
import hashlib
import hmac
import json
import os
import sys
from collections import OrderedDict
from contextlib import asynccontextmanager
from dataclasses import asdict
from pathlib import Path

import aiohttp
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, PlainTextResponse
from loguru import logger
from pipecat.frames.frames import Frame, InputAudioRawFrame, InterruptionFrame, OutputAudioRawFrame
from pipecat.serializers.base_serializer import FrameSerializer
from pipecat.transports.base_transport import TransportParams
from pipecat.transports.smallwebrtc.connection import SmallWebRTCConnection
from pipecat.transports.smallwebrtc.transport import SmallWebRTCTransport
from pipecat.transports.websocket.fastapi import FastAPIWebsocketParams, FastAPIWebsocketTransport
from pipecat.transports.whatsapp.api import WhatsAppApi, WhatsAppConnectCall, WhatsAppWebhookRequest
from pipecat.transports.whatsapp.client import WhatsAppClient

from agent import Call, run_call

load_dotenv()

# The library's debug log prints callers' numbers and words. Keep those out of the server log.
logger.remove()
logger.add(sys.stderr, level=os.getenv("LOG_LEVEL") or "INFO")

HERE = Path(__file__).parent
CALLS_FILE = Path(os.getenv("CALLS_FILE") or HERE / "data" / "calls.jsonl")
MAX_CALL_SECONDS = int(os.getenv("MAX_CALL_MINUTES") or 8) * 60
MAX_CALLS_AT_ONCE = int(os.getenv("MAX_CALLS_AT_ONCE") or 2)
WHATSAPP_KEYS = ("WHATSAPP_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN")


def setting(name: str) -> str:
    return (os.getenv(name) or "").strip()


def missing_whatsapp_settings() -> list[str]:
    return [name for name in WHATSAPP_KEYS if not setting(name)]


class WhatsApp:
    """The WhatsApp side: answers calls, hangs up, and sends the owner a message."""

    def __init__(self, session: aiohttp.ClientSession):
        self.session = session
        self.number_id = setting("WHATSAPP_PHONE_NUMBER_ID")
        args = {"whatsapp_token": setting("WHATSAPP_TOKEN"), "phone_number_id": self.number_id, "session": session}
        self.client = WhatsAppClient(**args)  # the signature is checked in the webhook below
        self.calls = WhatsAppApi(**args)
        self.seen: OrderedDict[str, None] = OrderedDict()

    def is_repeat(self, call_id: str) -> bool:
        """Meta can send the same event twice. Answer each call once."""
        if call_id in self.seen:
            return True
        self.seen[call_id] = None
        if len(self.seen) > 500:
            self.seen.popitem(last=False)
        return False

    async def post(self, path: str, body: dict) -> dict:
        async with self.session.post(
            f"{WhatsAppApi.BASE_URL}{self.number_id}/{path}",
            headers={"Authorization": f"Bearer {setting('WHATSAPP_TOKEN')}"},
            json=body,
            timeout=aiohttp.ClientTimeout(total=20),
        ) as response:
            result = await response.json(content_type=None)
        if response.status >= 400:
            error = result.get("error", {}) if isinstance(result, dict) else {}
            raise RuntimeError(f"{error.get('message', 'Meta refused the request')} (code {error.get('code', response.status)})")
        return result

    async def message_owner(self, text: str):
        owner = "".join(filter(str.isdigit, setting("OWNER_WHATSAPP")))
        if owner:
            await self.post(
                "messages",
                {"messaging_product": "whatsapp", "to": owner, "type": "text", "text": {"body": text[:4000]}},
            )


class State:
    whatsapp: WhatsApp | None = None
    active = 0
    tasks: set[asyncio.Task] = set()


state = State()


def in_background(coroutine):
    task = asyncio.create_task(coroutine)
    state.tasks.add(task)
    task.add_done_callback(state.tasks.discard)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    async with aiohttp.ClientSession() as session:
        if missing := missing_whatsapp_settings():
            logger.warning("WhatsApp calls are off. Not set: {}", ", ".join(missing))
        else:
            state.whatsapp = WhatsApp(session)
            logger.info("WhatsApp calls are on")
        yield
        if state.whatsapp:
            await state.whatsapp.client.terminate_all_calls()
        state.whatsapp = None


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


# ---------- running a call ----------


async def handle_call(transport, call: Call) -> bool:
    """Run one call, then store it and tell the owner."""
    state.active += 1
    caller_left = False
    try:
        caller_left = await run_call(transport, call, MAX_CALL_SECONDS)
    except Exception as error:
        logger.exception("Call {} failed", call.id)
        call.error = call.error or f"{type(error).__name__}: {error}"[:300]
    finally:
        state.active -= 1
    save_call(call)
    if call.channel == "whatsapp" and state.whatsapp:
        try:
            await state.whatsapp.message_owner(call.message_for_owner())
        except Exception as error:
            logger.error("Could not message the owner: {}. The call is still in the list.", error)
    return caller_left


def save_call(call: Call):
    CALLS_FILE.parent.mkdir(parents=True, exist_ok=True)
    with CALLS_FILE.open("a", encoding="utf-8") as file:
        file.write(json.dumps(asdict(call), ensure_ascii=False) + "\n")


def recent_calls(limit: int = 30) -> list[dict]:
    if not CALLS_FILE.exists():
        return []
    lines = CALLS_FILE.read_text(encoding="utf-8").splitlines()[-limit:]
    return [json.loads(line) for line in reversed(lines)]


# ---------- WhatsApp calls ----------


def clean_webhook(body: dict, number_id: str) -> tuple[list[dict], str]:
    """Pick our call events out of a webhook, in the exact shape the call library accepts.

    Meta adds and drops optional fields, and one unexpected field would lose the call.
    """
    events, name = [], ""
    for entry in body.get("entry") or []:
        for change in entry.get("changes") or []:
            value = change.get("value") or {}
            metadata = value.get("metadata") or {}
            if change.get("field") != "calls" or metadata.get("phone_number_id") != number_id:
                continue
            contacts = value.get("contacts") or [{}]
            name = (contacts[0].get("profile") or {}).get("name") or ""
            for raw in value.get("calls") or []:
                kind = raw.get("event")
                if kind not in ("connect", "terminate") or not raw.get("id"):
                    continue
                if kind == "connect" and (raw.get("session") or {}).get("sdp_type") != "offer":
                    continue
                event = {
                    "id": raw["id"],
                    "from": str(raw.get("from") or raw.get("from_user_id") or ""),
                    "to": str(raw.get("to") or ""),
                    "event": kind,
                    "timestamp": str(raw.get("timestamp") or ""),
                    "direction": raw.get("direction"),
                }
                new_value = {
                    "messaging_product": "whatsapp",
                    "metadata": {
                        "display_phone_number": str(metadata.get("display_phone_number") or ""),
                        "phone_number_id": number_id,
                    },
                    "calls": [event],
                }
                if kind == "connect":
                    event["session"] = {"sdp": raw["session"]["sdp"], "sdp_type": "offer"}
                    new_value["contacts"] = []
                events.append(
                    {
                        "object": "whatsapp_business_account",
                        "entry": [{"id": str(entry.get("id") or ""), "changes": [{"field": "calls", "value": new_value}]}],
                    }
                )
    return events, name


async def process_call_event(event: dict, profile_name: str):
    whatsapp = state.whatsapp
    if not whatsapp:
        return
    raw = event["entry"][0]["changes"][0]["value"]["calls"][0]

    async def on_answered(connection: SmallWebRTCConnection, info: WhatsAppConnectCall):
        number = info.from_ if info.from_.isdigit() else ""
        call = Call(channel="whatsapp", caller_number=number, profile_name=profile_name)
        transport = SmallWebRTCTransport(
            webrtc_connection=connection,
            params=TransportParams(audio_in_enabled=True, audio_out_enabled=True),
        )

        async def talk():
            if not await handle_call(transport, call):
                await whatsapp.calls.terminate_call_to_whatsapp(info.id)

        in_background(talk())

    try:
        if raw["event"] == "connect":
            if whatsapp.is_repeat(raw["id"]):
                return
            if state.active >= MAX_CALLS_AT_ONCE:
                logger.warning("All lines are busy, so a call was rejected")
                await whatsapp.calls.reject_call_to_whatsapp(raw["id"])
                number = f"+{raw['from']}" if raw["from"].isdigit() else "not known"
                await whatsapp.message_owner(f"📞 Missed call, the line was busy\nNumber: {number}")
                return
        await whatsapp.client.handle_webhook_request(WhatsAppWebhookRequest.model_validate(event), on_answered)
    except Exception:
        logger.exception("Could not handle the WhatsApp call event")


@app.get("/whatsapp", response_class=PlainTextResponse)
async def verify_webhook(request: Request):
    """Meta opens this once, when the webhook address is saved."""
    query = request.query_params
    expected = setting("WHATSAPP_VERIFY_TOKEN")
    given = query.get("hub.verify_token", "").replace(" ", "+")  # a "+" in the token can arrive as a space
    if query.get("hub.mode") != "subscribe" or not expected or not hmac.compare_digest(given.encode(), expected.encode()):
        raise HTTPException(403, "Wrong verify token")
    return query.get("hub.challenge", "")


@app.post("/whatsapp")
async def whatsapp_webhook(request: Request, x_hub_signature_256: str = Header("")):
    if not state.whatsapp:
        raise HTTPException(503, "WhatsApp is not set up")
    raw = await request.body()
    expected = "sha256=" + hmac.new(setting("WHATSAPP_APP_SECRET").encode(), raw, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(x_hub_signature_256.encode(), expected.encode()):
        raise HTTPException(403, "Wrong signature")
    events, name = clean_webhook(json.loads(raw), state.whatsapp.number_id)
    for event in events:
        in_background(process_call_event(event, name))  # reply to Meta at once, or it sends the event again
    return {"ok": True}


# ---------- browser test page ----------


def password_ok(given: str) -> bool:
    expected = setting("TEST_PASSWORD")
    return bool(expected) and hmac.compare_digest(given.encode(), expected.encode())


def require_password(x_test_password: str = Header("")):
    if not password_ok(x_test_password):
        raise HTTPException(401, "Wrong password")


class BrowserAudio(FrameSerializer):
    """Plain 16-bit audio both ways, plus a "clear" note when the caller interrupts."""

    async def serialize(self, frame: Frame):
        if isinstance(frame, OutputAudioRawFrame):
            return frame.audio
        if isinstance(frame, InterruptionFrame):
            return '{"type":"clear"}'
        return None

    async def deserialize(self, data: str | bytes):
        if isinstance(data, bytes) and data and len(data) % 2 == 0:
            return InputAudioRawFrame(audio=data, sample_rate=16000, num_channels=1)
        return None


@app.get("/")
async def test_page():
    return FileResponse(HERE / "web" / "test.html")


@app.get("/health")
async def health():
    return {"ok": True}


@app.get("/api/status", dependencies=[Depends(require_password)])
async def status():
    return {
        "google_key": bool(setting("GOOGLE_API_KEY")),
        "whatsapp_missing": missing_whatsapp_settings(),
        "owner_number": bool(setting("OWNER_WHATSAPP")),
        "calls": recent_calls(),
    }


@app.post("/api/turn-on-calls", dependencies=[Depends(require_password)])
async def turn_on_calls():
    """Calling is off on a new number until this setting is sent to Meta."""
    if not state.whatsapp:
        raise HTTPException(400, f"Add these settings first: {', '.join(missing_whatsapp_settings())}")
    try:
        await state.whatsapp.post("settings", {"calling": {"status": "ENABLED", "call_icon_visibility": "DEFAULT"}})
    except Exception as error:
        raise HTTPException(502, str(error)) from error
    return {"ok": True}


@app.websocket("/ws")
async def browser_call(websocket: WebSocket):
    await websocket.accept()
    try:
        first = await asyncio.wait_for(websocket.receive_json(), timeout=10)
    except (TimeoutError, ValueError, KeyError, WebSocketDisconnect):
        return
    if not isinstance(first, dict) or not password_ok(str(first.get("password", ""))):
        await websocket.close(4401, "Wrong password")
        return
    if not setting("GOOGLE_API_KEY"):
        await websocket.close(4400, "GOOGLE_API_KEY is not set")
        return
    if state.active >= MAX_CALLS_AT_ONCE:
        await websocket.close(4429, "Another call is running")
        return
    transport = FastAPIWebsocketTransport(
        websocket=websocket,
        params=FastAPIWebsocketParams(
            audio_in_enabled=True,
            audio_out_enabled=True,
            audio_in_sample_rate=16000,
            audio_out_sample_rate=24000,
            serializer=BrowserAudio(),
        ),
    )
    await handle_call(transport, Call(channel="browser test"))
