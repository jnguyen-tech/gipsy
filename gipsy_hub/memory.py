"""
Cherno Alpha's memory: notes John asks it to keep, plus a log of past chats.

  memory/notes.json   "Remember that my lab is in room 204"  -> one note
  memory/chats.jsonl  every question + answer, one line each (newest last)

Both live on John's PC only (git-ignored; the repo is public).

Searching works like the knowledge pack (knowledge.py): each note and chat is
turned into an embedding with nomic-embed-text when it's saved, and a
question is matched by cosine similarity. Without the embedding model it
falls back to matching words.

Tools for the model:
  remember(note)  save a note
  recall(query)   find notes and past chats about something
"""

from __future__ import annotations

import asyncio
import json
import logging
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

import httpx

from knowledge import cosine, words

log = logging.getLogger("gipsy")


class Memory:
    def __init__(self, folder: Path, cfg: dict[str, Any], max_chats: int = 2000) -> None:
        self.folder = folder
        self.cfg = cfg  # the hub's settings: ollama_url, embed_model, memory_log_chats
        self.max_chats = max_chats
        self._lock = asyncio.Lock()

    @property
    def ollama_url(self) -> str:
        return self.cfg["ollama_url"]

    @property
    def embed_model(self) -> str:
        return self.cfg.get("embed_model", "nomic-embed-text")

    @property
    def log_chats(self) -> bool:
        return bool(self.cfg.get("memory_log_chats", True))

    @property
    def notes_path(self) -> Path:
        return self.folder / "notes.json"

    @property
    def chats_path(self) -> Path:
        return self.folder / "chats.jsonl"

    # ---------------------------------------------------------- storage --

    def notes(self) -> list[dict[str, Any]]:
        try:
            return json.loads(self.notes_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return []

    def _save_notes(self, notes: list[dict[str, Any]]) -> None:
        self.folder.mkdir(parents=True, exist_ok=True)
        self.notes_path.write_text(json.dumps(notes, indent=1), encoding="utf-8")

    def chats(self) -> list[dict[str, Any]]:
        out = []
        try:
            for line in self.chats_path.read_text(encoding="utf-8").splitlines():
                try:
                    out.append(json.loads(line))
                except ValueError:
                    pass
        except OSError:
            pass
        return out

    async def _embed(self, text: str, kind: str) -> Optional[list[float]]:
        # nomic-embed-text wants "search_document:" / "search_query:" prefixes.
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(30, connect=3)) as c:
                r = await c.post(f"{self.ollama_url}/api/embed", json={"model": self.embed_model, "input": [f"{kind}: {text}"]})
                r.raise_for_status()
                return r.json()["embeddings"][0]
        except Exception:
            return None

    # ------------------------------------------------------------ notes --

    async def remember(self, note: str) -> dict[str, Any]:
        note = (note or "").strip()
        if not note:
            raise ValueError("Nothing to remember")
        item = {"id": uuid.uuid4().hex[:8], "text": note[:1000], "when": datetime.now().isoformat(timespec="minutes"),
                "vec": await self._embed(note, "search_document")}
        async with self._lock:
            notes = self.notes()
            notes.append(item)
            self._save_notes(notes)
        log.info("Memory: remembered %r", note[:80])
        return {"id": item["id"], "text": item["text"], "when": item["when"]}

    async def forget(self, note_id: str) -> bool:
        async with self._lock:
            notes = self.notes()
            keep = [n for n in notes if n.get("id") != note_id]
            self._save_notes(keep)
        return len(keep) != len(notes)

    # ------------------------------------------------------------ chats --

    async def log_exchange(self, agent: str, user: str, reply: str) -> None:
        """Save one question + answer. Runs after the reply, so it never slows Gipsy down."""
        if not self.log_chats or not user.strip() or not reply.strip():
            return
        text = f"John: {user.strip()}\n{agent}: {reply.strip()}"
        item = {"when": datetime.now().isoformat(timespec="minutes"), "agent": agent,
                "user": user.strip()[:1500], "reply": reply.strip()[:3000],
                "vec": await self._embed(text[:2000], "search_document")}
        async with self._lock:
            self.folder.mkdir(parents=True, exist_ok=True)
            with self.chats_path.open("a", encoding="utf-8") as f:
                f.write(json.dumps(item) + "\n")
            # Keep the file from growing forever.
            lines = self.chats_path.read_text(encoding="utf-8").splitlines()
            if len(lines) > self.max_chats * 1.1:
                self.chats_path.write_text("\n".join(lines[-self.max_chats:]) + "\n", encoding="utf-8")

    # ----------------------------------------------------------- search --

    async def recall(self, query: str, k: int = 5) -> dict[str, Any]:
        query = (query or "").strip()
        notes = self.notes()
        chats = self.chats()[-500:]
        items = [("note", n, n["text"]) for n in notes] + [
            ("chat", c, f"John: {c['user']}\n{c.get('agent', 'Gipsy')}: {c['reply']}") for c in chats
        ]
        if not items:
            return {"found": [], "note": "Memory is empty so far."}
        if not query:  # "what do you remember?" -> newest notes
            picked = [(1.0, kind, it) for kind, it, _ in items if kind == "note"][-k:]
        else:
            qv = await self._embed(query, "search_query")
            scored: list[tuple[float, str, dict[str, Any]]] = []
            q = set(words(query))
            for kind, it, text in items:
                if qv and it.get("vec"):
                    s = cosine(qv, it["vec"])
                    if s < 0.5:
                        continue
                else:
                    hit = q & set(words(text))
                    if not hit:
                        continue
                    s = len(hit) / (len(q) or 1)
                if kind == "note":
                    s += 0.05  # notes John asked to keep beat chat chatter
                scored.append((s, kind, it))
            picked = sorted(scored, key=lambda x: -x[0])[:k]
        found = []
        for s, kind, it in picked:
            if kind == "note":
                found.append({"type": "note", "when": it["when"], "text": it["text"]})
            else:
                found.append({"type": "past chat", "when": it["when"], "john_said": it["user"][:400],
                              "answer": it["reply"][:400], "agent": it.get("agent", "")})
        return {"found": found} if found else {"found": [], "note": f"Nothing in memory about '{query}'."}


TOOLS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "remember",
            "description": "Save a note to John's long-term memory when he asks you to remember or note something.",
            "parameters": {
                "type": "object",
                "properties": {"note": {"type": "string", "description": "The fact to keep, in a full sentence"}},
                "required": ["note"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "recall",
            "description": (
                "Search John's saved notes and past chats. Use for 'what did I tell you about...', "
                "'do you remember...', 'what did we talk about last time'. Empty query = newest notes."
            ),
            "parameters": {
                "type": "object",
                "properties": {"query": {"type": "string", "description": "What to look for"}},
            },
        },
    },
]

DESCRIPTIONS = {
    "remember": lambda a: "Saving a note",
    "recall": lambda a: f"Searching my memory: {a.get('query', '')}".rstrip(": "),
}


def install_tools(mem: Memory, tools_module: Any) -> None:
    async def _remember(note: str) -> dict[str, Any]:
        return {"saved": await mem.remember(note)}

    async def _recall(query: str = "") -> dict[str, Any]:
        return await mem.recall(query)

    names = {t["function"]["name"] for t in tools_module.TOOLS}
    tools_module.TOOLS.extend(t for t in TOOLS if t["function"]["name"] not in names)
    tools_module.FUNCTIONS.update({"remember": _remember, "recall": _recall})
    tools_module.EXTRA_DESCRIPTIONS.update(DESCRIPTIONS)

