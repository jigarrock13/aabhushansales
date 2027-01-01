"""Full calls through the real server code, with local stand-ins for Google and Meta."""

import asyncio
import fractions
import hashlib
import hmac
import json
import sys
from contextlib import asynccontextmanager
from pathlib import Path

import aiohttp
import numpy as np
import pytest
import uvicorn
from aiortc import RTCPeerConnection, RTCSessionDescription
from aiortc.mediastreams import AudioStreamTrack
from av import AudioFrame
from google.genai import live

sys.path[:0] = [str(Path(__file__).parents[1]), str(Path(__file__).parent)]
import agent  # noqa: E402
import server  # noqa: E402
from fakes import FakeGoogle, FakeMeta, loudness, serve, tone  # noqa: E402

SECRET, NUMBER_ID = "app-secret", "12345"
real_connect = live.ws_connect


def connect_without_tls(uri, **options):
    """Google's client always uses TLS. The stand-in on this machine has none."""
    options.pop("ssl", None)
    return real_connect(uri.replace("wss://127.0.0.1", "ws://127.0.0.1"), **options)


@asynccontextmanager
async def running(monkeypatch, tmp_path, google=None, meta=None, **settings):
    google, meta = google or FakeGoogle(), meta or FakeMeta()
    google_runner, google_port = await serve(google.handler)
    meta_runner, meta_port = await serve(meta.handler)
    values = {
        "GOOGLE_API_KEY": "test-key",
        "GOOGLE_GEMINI_BASE_URL": f"http://127.0.0.1:{google_port}",
        "TEST_PASSWORD": "pass",
        "WHATSAPP_TOKEN": "token",
        "WHATSAPP_PHONE_NUMBER_ID": NUMBER_ID,
        "WHATSAPP_APP_SECRET": SECRET,
        "WHATSAPP_VERIFY_TOKEN": "ver+ify",
        "OWNER_WHATSAPP": "+91 90000 00000",
    } | settings
    for name, value in values.items():
        monkeypatch.setenv(name, value)
    for name in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "ALL_PROXY", "all_proxy"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(live, "ws_connect", connect_without_tls)
    monkeypatch.setattr(server, "CALLS_FILE", tmp_path / "calls.jsonl")
    monkeypatch.setattr(server.WhatsAppApi, "BASE_URL", f"http://127.0.0.1:{meta_port}/")
    web = uvicorn.Server(uvicorn.Config(server.app, host="127.0.0.1", port=0, log_level="warning"))
    task = asyncio.create_task(web.serve())
    while not web.started:
        await asyncio.sleep(0.02)
    if server.state.whatsapp:
        server.state.whatsapp.client.update_ice_servers([])
    url = f"http://127.0.0.1:{web.servers[0].sockets[0].getsockname()[1]}"
    try:
        async with aiohttp.ClientSession(url) as client:
            yield client, google, meta
    finally:
        web.should_exit = True
        await task
        await google_runner.cleanup()
        await meta_runner.cleanup()


async def until(check, seconds=15):
    async with asyncio.timeout(seconds):
        while not check():
            await asyncio.sleep(0.05)


class Voice(AudioStreamTrack):
    """The caller's voice: a tone that starts after one second."""

    loud = True

    def __init__(self):
        super().__init__()
        self.n = 0

    async def recv(self):
        await asyncio.sleep(0.02)
        t = np.arange(self.n, self.n + 960)
        quiet = self.n < 48000 or not self.loud
        pcm = (np.zeros(960) if quiet else 9000 * np.sin(2 * np.pi * 300 * t / 48000)).astype(np.int16)
        frame = AudioFrame.from_ndarray(pcm[None, :], layout="mono")
        frame.sample_rate, frame.pts, frame.time_base = 48000, self.n, fractions.Fraction(1, 48000)
        self.n += 960
        return frame


def webhook(event, call_id="call-1", **extra):
    call = {"id": call_id, "from": "919811111111", "to": "15550001111", "event": event, "timestamp": "1767225600"} | extra
    value = {
        "messaging_product": "whatsapp",
        "metadata": {"display_phone_number": "15550001111", "phone_number_id": NUMBER_ID},
        "contacts": [{"profile": {"name": "Ravi"}}],
        "calls": [call],
    }
    return {"object": "whatsapp_business_account", "entry": [{"id": "1", "changes": [{"field": "calls", "value": value}]}]}


async def post(client, body, secret=SECRET):
    raw = json.dumps(body).encode()
    signature = "sha256=" + hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()
    async with client.post("/whatsapp", data=raw, headers={"X-Hub-Signature-256": signature}) as response:
        return response.status


async def phone(client, meta, repeats=1):
    """A customer's phone: calls in, and measures the agent's voice."""
    peer, heard = RTCPeerConnection(), []
    peer.addTrack(Voice())

    @peer.on("track")
    def on_track(track):
        async def listen():
            while True:
                try:
                    frame = await track.recv()
                except Exception:
                    return
                heard.append(loudness(frame.to_ndarray().astype("<i2").tobytes()))

        asyncio.ensure_future(listen())

    await peer.setLocalDescription(await peer.createOffer())
    body = webhook("connect", session={"sdp": peer.localDescription.sdp, "sdp_type": "offer"}, new_meta_field="x")
    for _ in range(repeats):
        assert await post(client, body) == 200
    await asyncio.wait_for(meta.accepted.wait(), 10)
    answer = next(b for b in meta.sent("calls") if b["action"] == "accept")["session"]["sdp"]
    await peer.setRemoteDescription(RTCSessionDescription(answer, "answer"))
    return peer, heard


def stored(tmp_path):
    path = tmp_path / "calls.jsonl"
    return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []


def test_whatsapp_call_from_answer_to_owner_message(monkeypatch, tmp_path):
    async def go():
        async with running(monkeypatch, tmp_path) as (client, google, meta):
            peer, heard = await phone(client, meta, repeats=2)  # Meta sometimes sends an event twice
            await until(lambda: meta.sent("messages") and "terminate" in meta.actions())
            await peer.close()
            assert meta.actions() == ["pre_accept", "accept", "terminate"]
            assert max(heard) > 1000, "the customer did not hear the agent"
            assert google.heard > 0.5, "the agent did not hear the customer"
            assert google.setup["model"] == "models/gemini-live-1"
            assert "Business facts" in json.dumps(google.setup["systemInstruction"])

            (call,) = stored(tmp_path)
            assert call["error"] == ""
            assert google.tool_replies == ["save_call_details", "end_call"]
            assert call["details"] == {
                "reason": "new_enquiry", "summary": "Wants 100 jhumkas in Mumbai.",
                "items": "Jhumka", "quantity": "100", "city": "Mumbai",
            }  # fmt: skip
            assert any(line.startswith("Caller: Sau jhumka") for line in call["transcript"])
            (message,) = meta.sent("messages")
            assert message["to"] == "919000000000"
            for part in ("Ravi", "+919811111111", "100", "Mumbai", "new enquiry"):
                assert part in message["text"]["body"]

    asyncio.run(go())


def test_customer_hangs_up_first(monkeypatch, tmp_path):
    async def go():
        async with running(monkeypatch, tmp_path, FakeGoogle(hang_up=False)) as (client, google, meta):
            peer, _ = await phone(client, meta)
            await until(lambda: google.tool_replies)
            assert await post(client, webhook("terminate", status=["COMPLETED"], duration=7, start_time=1767225600)) == 200
            await until(lambda: meta.sent("messages"))
            await peer.close()
            assert stored(tmp_path)[0]["error"] == ""
            assert server.state.active == 0
            assert "terminate" not in meta.actions()

    asyncio.run(go())


def test_call_is_kept_when_owner_message_fails(monkeypatch, tmp_path):
    async def go():
        async with running(monkeypatch, tmp_path, meta=FakeMeta(refuse_messages=True)) as (client, _, meta):
            peer, _ = await phone(client, meta)
            await until(lambda: "terminate" in meta.actions())
            await peer.close()
            assert len(stored(tmp_path)) == 1

    asyncio.run(go())


def test_busy_line_rejects_and_tells_owner(monkeypatch, tmp_path):
    async def go():
        async with running(monkeypatch, tmp_path) as (client, _, meta):
            monkeypatch.setattr(server, "MAX_CALLS_AT_ONCE", 0)
            await post(client, webhook("connect", session={"sdp": "x", "sdp_type": "offer"}))
            await until(lambda: meta.sent("messages"))
            assert meta.actions() == ["reject"]
            assert "+919811111111" in meta.sent("messages")[0]["text"]["body"]

    asyncio.run(go())


async def browser_call(client, password="pass"):
    audio, closed, notes = b"", None, []
    async with client.ws_connect("/ws") as ws:
        await ws.send_json({"password": password})

        async def speak():
            await asyncio.sleep(1)
            pcm = tone(16000, 3, 300)
            for i in range(0, len(pcm), 640):
                if ws.closed:
                    return
                await ws.send_bytes(pcm[i : i + 640])
                await asyncio.sleep(0.02)

        task = asyncio.create_task(speak())
        async for message in ws:
            if message.type == aiohttp.WSMsgType.BINARY:
                audio += message.data
            else:
                notes.append(message.data)
        closed = ws.close_code
        task.cancel()
    return audio, closed, notes


def test_browser_call(monkeypatch, tmp_path):
    async def go():
        async with running(monkeypatch, tmp_path) as (client, google, meta):
            audio, *_ = await asyncio.wait_for(browser_call(client), 20)
            assert loudness(audio) > 1000
            await until(lambda: stored(tmp_path))
            assert stored(tmp_path)[0]["details"]["quantity"] == "100"
            assert stored(tmp_path)[0]["error"] == ""
            assert google.tool_replies == ["save_call_details", "end_call"]
            assert len(audio) / 48000 > 1.1, "the goodbye was cut off"
            assert not meta.sent("messages"), "a browser test must not message the owner"
            async with client.get("/api/status", headers={"X-Test-Password": "pass"}) as response:
                assert (await response.json())["calls"][0]["channel"] == "browser test"

    asyncio.run(go())


def test_agent_stops_talking_when_interrupted(monkeypatch, tmp_path):
    async def go():
        async with running(monkeypatch, tmp_path, FakeGoogle(greeting_seconds=12)) as (client, _, _meta):
            audio, _, notes = await asyncio.wait_for(browser_call(client), 20)
            assert '{"type":"clear"}' in notes
            assert len(audio) / 48000 < 8, "the agent kept reading its 12 second greeting"

    asyncio.run(go())


def test_refused_google_key_ends_the_call_with_a_reason(monkeypatch, tmp_path):
    async def go():
        async with running(monkeypatch, tmp_path, FakeGoogle(refuse=True)) as (client, _, _meta):
            await asyncio.wait_for(browser_call(client), 30)
            await until(lambda: stored(tmp_path))
            assert "key" in stored(tmp_path)[0]["error"].lower()

    asyncio.run(go())


def test_long_call_is_stopped(monkeypatch, tmp_path):
    async def go():
        monkeypatch.setattr(server, "MAX_CALL_SECONDS", 2)
        async with running(monkeypatch, tmp_path, FakeGoogle(hang_up=False)) as (client, _, _meta):
            await asyncio.wait_for(browser_call(client), 15)
            await until(lambda: stored(tmp_path))
            assert 2 <= stored(tmp_path)[0]["seconds"] <= 8

    asyncio.run(go())


def test_silent_call_is_ended(monkeypatch, tmp_path):
    async def go():
        monkeypatch.setattr(agent, "SILENCE_LIMIT_SECS", 2)
        monkeypatch.setattr(Voice, "loud", False)
        async with running(monkeypatch, tmp_path) as (client, _, meta):
            peer, _ = await phone(client, meta)
            await until(lambda: "terminate" in meta.actions())
            await peer.close()
            assert "Caller said: nothing" in meta.sent("messages")[0]["text"]["body"]

    asyncio.run(go())


def test_strangers_are_kept_out(monkeypatch, tmp_path):
    async def go():
        async with running(monkeypatch, tmp_path) as (client, _, meta):
            assert await post(client, webhook("connect"), secret="wrong") == 403
            assert (await browser_call(client, "wrong"))[1] == 4401
            for path in ("/api/status", "/whatsapp?hub.mode=subscribe&hub.verify_token=no&hub.challenge=7"):
                assert (await client.get(path)).status in (401, 403)
            assert (await client.post("/api/turn-on-calls")).status == 401
            ok = await client.get("/whatsapp?hub.mode=subscribe&hub.verify_token=ver+ify&hub.challenge=7")
            assert (ok.status, await ok.text()) == (200, "7")
            assert not meta.requests and not stored(tmp_path)

    asyncio.run(go())


def test_other_webhooks_and_other_numbers_are_ignored(monkeypatch, tmp_path):
    async def go():
        async with running(monkeypatch, tmp_path) as (client, _, meta):
            text = {"entry": [{"changes": [{"field": "messages", "value": {"messages": [{"id": "1"}]}}]}]}
            other = webhook("connect", session={"sdp": "x", "sdp_type": "offer"})
            other["entry"][0]["changes"][0]["value"]["metadata"]["phone_number_id"] = "999"
            assert [await post(client, text), await post(client, other)] == [200, 200]
            await asyncio.sleep(0.2)
            assert not meta.requests

    asyncio.run(go())


def test_page_works_before_whatsapp_is_set_up(monkeypatch, tmp_path):
    async def go():
        async with running(monkeypatch, tmp_path, WHATSAPP_TOKEN="") as (client, _, _meta):
            headers = {"X-Test-Password": "pass"}
            assert (await (await client.get("/api/status", headers=headers)).json())["whatsapp_missing"] == ["WHATSAPP_TOKEN"]
            assert (await client.post("/api/turn-on-calls", headers=headers)).status == 400
            assert (await client.get("/")).status == 200

    asyncio.run(go())


@pytest.mark.parametrize("password", ["", " "])
def test_no_password_set_means_nobody_gets_in(monkeypatch, password):
    monkeypatch.setenv("TEST_PASSWORD", password)
    assert not server.password_ok(password) and not server.password_ok("")
