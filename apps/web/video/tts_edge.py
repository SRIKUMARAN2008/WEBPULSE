"""Narration with Microsoft's online neural voices (edge-tts), as 48 kHz mono WAVs.

Usage: python tts_edge.py <out-dir> [voice] [rate]
Same file names as tts.ps1, so record.mjs / compose.mjs work unchanged.
"""

import asyncio
import json
import subprocess
import sys
from pathlib import Path

import edge_tts

OUT = Path(sys.argv[1])
VOICE = sys.argv[2] if len(sys.argv) > 2 else "en-US-AndrewNeural"
RATE = sys.argv[3] if len(sys.argv) > 3 else "+0%"
LINES = json.loads((Path(__file__).parent / "lines.json").read_text(encoding="utf-8"))


def jobs():
    for name, text in LINES.items():
        if "{n}" in text:
            for n in range(6, 31):
                yield f"{name}-{n}", text.replace("{n}", str(n))
        else:
            yield name, text


async def make(name, text, sem):
    async with sem:
        if (OUT / f"{name}.wav").exists():
            return
        mp3 = OUT / f"{name}.mp3"
        for attempt in range(5):  # the online service sometimes drops the connection
            try:
                await edge_tts.Communicate(text, VOICE, rate=RATE).save(str(mp3))
                break
            except Exception:
                if attempt == 4:
                    raise
                await asyncio.sleep(2 + attempt * 2)
        subprocess.run(
            ["ffmpeg", "-v", "error", "-y", "-i", str(mp3), "-ar", "48000", "-ac", "1",
             str(OUT / f"{name}.wav")],
            check=True,
        )
        mp3.unlink()


async def main():
    OUT.mkdir(parents=True, exist_ok=True)
    sem = asyncio.Semaphore(2)
    await asyncio.gather(*(make(n, t, sem) for n, t in jobs()))


asyncio.run(main())
