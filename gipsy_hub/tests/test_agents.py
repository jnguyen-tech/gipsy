"""Nexus agents: the router, model fallbacks, VRAM swaps, handoff and memory.

Run from gipsy_hub/:   python -m unittest discover tests
A fake Ollama runs on a local port, so no real models are needed.
"""

import asyncio
import json
import socket
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))

import uvicorn  # noqa: E402
from fastapi import FastAPI, Request  # noqa: E402
from fastapi.responses import JSONResponse, StreamingResponse  # noqa: E402

import agents  # noqa: E402
import memory  # noqa: E402

# ------------------------------------------------------------ fake Ollama --

fake = FastAPI()
STATE = {"installed": ["qwen3:8b", "nomic-embed-text:latest"], "loaded": [], "router_pick": "striker"}
CALLS: list[tuple[str, dict]] = []


@fake.get("/api/tags")
async def tags():
    return {"models": [{"name": n} for n in STATE["installed"]]}


@fake.get("/api/ps")
async def ps():
    return {"models": STATE["loaded"]}


@fake.post("/api/generate")
async def generate(req: Request):
    body = await req.json()
    CALLS.append(("generate", body))
    if body.get("keep_alive") == 0:
        STATE["loaded"] = [m for m in STATE["loaded"] if m["name"] != body["model"]]
    return {"done": True}


@fake.post("/api/chat")
async def chat(req: Request):
    body = await req.json()
    CALLS.append(("chat", body))
    if body.get("format"):  # the router asking which agent
        return {"message": {"role": "assistant", "content": json.dumps({"agent": STATE["router_pick"]})}}

    def lines():
        yield json.dumps({"message": {"role": "assistant", "content": "On it."}, "done": False}) + "\n"
        yield json.dumps({"message": {"role": "assistant", "content": ""}, "done": True}) + "\n"

    return StreamingResponse(lines(), media_type="application/x-ndjson")


@fake.post("/api/embed")
async def embed(req: Request):
    return JSONResponse({"error": "model not found"}, status_code=404)


def free_port() -> int:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


PORT = free_port()
URL = f"http://127.0.0.1:{PORT}"
server = uvicorn.Server(uvicorn.Config(fake, host="127.0.0.1", port=PORT, log_level="error"))
threading.Thread(target=server.run, daemon=True).start()
for _ in range(100):
    if server.started:
        break
    time.sleep(0.05)


def run(coro):
    return asyncio.run(coro)


def nexus() -> agents.Nexus:
    return agents.Nexus(HERE / "agents.json", {"ollama_url": URL, "daily_model": "qwen3:8b"})


class RouterTests(unittest.TestCase):
    def setUp(self):
        self.nx = nexus()
        self.nx.router["use_model"] = False  # keyword-only unless a test turns it on
        CALLS.clear()

    def who(self, text, **kw):
        return run(self.nx.route(text, **kw)).agent.key

    def test_keywords(self):
        cases = {
            "What's gold at right now?": "striker",
            "Is NVDA above its 200 EMA?": "striker",
            "how do bond yields affect the housing market": "striker",
            "Remind me to email my professor tomorrow": "crimson",
            "What's on my schedule this week?": "crimson",
            "Remember that my lab is in room 204": "cherno",
            "Help me study for my biology exam": "cherno",
            "What did I tell you about my car?": "cherno",
            "What's the weather like?": "gipsy",
            "Tell me a joke about robots, please.": "gipsy",
            "hello": "gipsy",
        }
        for text, want in cases.items():
            self.assertEqual(self.who(text), want, text)

    def test_whole_words_only(self):
        # "fed" must not match "feed", "eth" must not match "method".
        self.assertEqual(self.nx.keyword_scores("feed the cat using this method"), {})

    def test_naming_an_agent_wins(self):
        self.assertEqual(self.who("Ask Striker about my homework"), "striker")
        self.assertEqual(self.who("Cherno, what's the price of gold?"), "cherno")
        self.assertEqual(self.who("back to Gipsy, what's gold at"), "gipsy")

    def test_app_can_force_an_agent(self):
        self.assertEqual(self.who("hello", forced="crimson"), "crimson")
        self.assertEqual(self.who("hello", forced="auto"), "gipsy")

    def test_disabled_agent_is_never_picked(self):
        self.assertEqual(self.who("Coyote, status report please"), "gipsy")
        self.assertNotIn("coyote", [a.key for a in self.nx.active()])

    def test_short_follow_up_stays_with_last_agent(self):
        self.nx.remember_route(self.nx.agents["striker"])
        self.assertEqual(self.who("why?"), "striker")
        self.assertEqual(self.who("and what about next month, does that change it"), "striker")
        self.nx.last_time -= 3600  # an hour later it's small talk again
        self.assertEqual(self.who("why?"), "gipsy")

    def test_model_breaks_ties(self):
        self.nx.router["use_model"] = True
        STATE["router_pick"] = "striker"
        # "market" (Striker) vs "tomorrow" (Crimson): same score, so ask the model.
        self.assertEqual(self.nx.keyword_scores("is the market open tomorrow"), {"striker": 1, "crimson": 1})
        r = run(self.nx.route("is the market open tomorrow", loaded_model="qwen3:14b"))
        self.assertEqual((r.agent.key, r.how), ("striker", "model"))
        body = [b for k, b in CALLS if k == "chat"][-1]
        self.assertEqual(body["model"], "qwen3:14b")  # used what was loaded: no model swap
        self.assertEqual(set(body["format"]["properties"]["agent"]["enum"]), {"striker", "crimson", "gipsy"})

    def test_model_failure_falls_back(self):
        self.nx.router["use_model"] = True
        STATE["router_pick"] = "nobody"
        self.assertEqual(self.who("could you walk me through how this whole thing works"), "gipsy")

    def test_handoff_lines(self):
        s, g = self.nx.agents["striker"], self.nx.agents["gipsy"]
        self.assertEqual(self.nx.handoff_line(s, "gipsy"), "Drifting to Striker Eureka.")
        self.assertEqual(self.nx.handoff_line(s, "striker"), "")  # not every time
        self.assertEqual(self.nx.handoff_line(g, None), "")
        self.assertEqual(self.nx.strip_handoff("Drifting to Striker Eureka. Gold is up."), "Gold is up.")

    def test_tools_per_agent(self):
        all_tools = [{"function": {"name": n}} for n in ["get_price", "add_task", "get_weather", "recall"]]
        names = lambda a: [t["function"]["name"] for t in self.nx.tools_for(self.nx.agents[a], all_tools)]  # noqa: E731
        self.assertEqual(names("striker"), ["get_price"])
        self.assertEqual(names("crimson"), ["add_task"])
        self.assertIn("recall", names("cherno"))

    def test_prompts(self):
        self.assertIsNone(self.nx.system_prompt(self.nx.agents["gipsy"], "now"))  # Gipsy keeps config.json's
        p = self.nx.system_prompt(self.nx.agents["striker"], "Monday")
        self.assertIn("Striker Eureka", p)
        self.assertIn("It is now Monday", p)
        self.assertIn("never tell John to buy or sell", p)


class ModelTests(unittest.TestCase):
    def setUp(self):
        self.nx = nexus()
        CALLS.clear()
        STATE["installed"] = ["qwen3:8b", "nomic-embed-text:latest"]

    def test_falls_back_when_14b_not_pulled(self):
        self.assertEqual(run(self.nx.pick_model(self.nx.agents["striker"])), "qwen3:8b")
        self.assertEqual(run(self.nx.pick_model(self.nx.agents["crimson"])), "qwen3:8b")
        STATE["installed"].append("qwen3:14b")
        self.nx._installed_at = 0
        self.assertEqual(run(self.nx.pick_model(self.nx.agents["striker"])), "qwen3:14b")

    def test_make_room_unloads_8b_for_14b(self):
        STATE["loaded"] = [
            {"name": "qwen3:8b", "size_vram": 6_800_000_000},
            {"name": "nomic-embed-text:latest", "size_vram": 600_000_000},
        ]
        gone = run(self.nx.make_room("qwen3:14b"))
        self.assertEqual(gone, ["qwen3:8b"])  # the embedder stays (it's on the keep list)
        self.assertEqual([m["name"] for m in STATE["loaded"]], ["nomic-embed-text:latest"])
        self.assertEqual(CALLS[-1][1], {"model": "qwen3:8b", "keep_alive": 0})

    def test_make_room_keeps_what_fits(self):
        STATE["loaded"] = [{"name": "qwen3:8b", "size_vram": 6_800_000_000}]
        self.assertEqual(run(self.nx.make_room("qwen3:4b")), [])  # 6.8 + 4.0 < 11
        self.assertEqual(run(self.nx.make_room("qwen3:8b")), [])  # already loaded

    def test_keep_alive_parsing(self):
        self.assertEqual(agents.seconds_of("4m"), 240)
        self.assertEqual(agents.seconds_of("30s"), 30)
        self.assertEqual(agents.seconds_of(90), 90)
        self.assertIsNone(agents.seconds_of("-1"))


class MemoryTests(unittest.TestCase):
    def setUp(self):
        self.mem = memory.Memory(Path(tempfile.mkdtemp()), {"ollama_url": URL})

    def test_remember_and_recall_without_embeddings(self):
        run(self.mem.remember("John's chemistry lab is in room 204 on Tuesdays"))
        run(self.mem.log_exchange("Striker Eureka", "What's a golden cross?", "When the 50 EMA crosses above the 200."))
        out = run(self.mem.recall("where is my chemistry lab"))
        self.assertEqual(out["found"][0]["type"], "note")
        self.assertIn("204", out["found"][0]["text"])
        out = run(self.mem.recall("golden cross"))
        self.assertEqual(out["found"][0]["type"], "past chat")
        self.assertEqual(run(self.mem.recall("volcanoes"))["found"], [])

    def test_forget(self):
        n = run(self.mem.remember("temporary"))
        self.assertTrue(run(self.mem.forget(n["id"])))
        self.assertEqual(self.mem.notes(), [])

    def test_chat_log_can_be_switched_off(self):
        self.mem.cfg["memory_log_chats"] = False
        run(self.mem.log_exchange("Gipsy", "hi", "hello"))
        self.assertEqual(self.mem.chats(), [])


if __name__ == "__main__":
    unittest.main()
