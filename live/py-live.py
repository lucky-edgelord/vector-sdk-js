"""Live check of vector-sdk-py main: stereo music, camera video and Blossom server choice."""
import asyncio
import faulthandler
import os
import sys
import time

import vector

SECS = int(os.environ.get("PHASE_SECS", "60"))


class Bot(vector.Client):
    async def on_ready(self):
        try:
            await self.run_test()
        except BaseException as e:  # noqa: BLE001 - a Rust panic arrives as a BaseException
            print("PY FAILED:", repr(e), flush=True)
            self.failed = True
        await self.close()

    async def run_test(self):
        print("PY: logged in as", self.user.id, flush=True)
        radio = bot_test = None
        for _ in range(90):
            for ch in self.get_all_channels():
                name = str(getattr(ch, "name", "")).lower()
                if "radio" in name and hasattr(ch, "connect"):
                    radio = ch
                if "bot test" in name:
                    bot_test = ch
            if radio and bot_test:
                break
            await asyncio.sleep(1)
        assert radio and bot_test, f"channels not found: radio={radio} bot_test={bot_test}"
        print("PY: found", radio.name, "and", bot_test.name, flush=True)

        print("PY: blossom enabled by default:", self.enabled_blossom_servers(), flush=True)
        m = await bot_test.send("Python live test: file on the default Blossom servers", file=vector.File("live/hello.txt"))
        print("PY: default upload ->", [a.url for a in m.attachments], flush=True)
        self.set_blossom_servers(["https://blossom.ditto.pub"])
        print("PY: blossom now:", self.enabled_blossom_servers(), flush=True)
        try:
            m = await bot_test.send("Python live test: file on a chosen Blossom server (blossom.ditto.pub)", file=vector.File("live/hello.txt"))
            print("PY: chosen upload ->", [a.url for a in m.attachments], flush=True)
        except Exception as e:  # noqa: BLE001
            print("PY: chosen upload FAILED:", e, flush=True)
        print("PY: reset ->", self.reset_blossom_servers(), flush=True)

        vc = await radio.connect()
        print("PY: joined voice; bitrate before =", vc.bitrate, flush=True)
        await bot_test.send(f"🎵 Python live test: music via vc.play(FFmpegPCMAudio) for {SECS}s (stereo, 128 kbit/s)")
        vc.play(vector.FFmpegPCMAudio("video-live-test/shanty.mp4"))
        await asyncio.sleep(3)
        print("PY: playing; bitrate now =", vc.bitrate, flush=True)
        await asyncio.sleep(SECS - 3)
        vc.stop()

        await bot_test.send(f"🎬 Python live test: vc.play_video() as a camera for {SECS}s")
        video = await vc.play_video("video-live-test/shanty.mp4")
        await asyncio.sleep(SECS)
        print("PY: video ended =", video.ended, "frames =", video.frames_sent, flush=True)
        video.stop()
        await vc.disconnect()
        await bot_test.send("✅ Python live test done")


# If it stalls, show where: every Python thread's stack after 4 minutes (and again every 4 minutes).
faulthandler.dump_traceback_later(240, repeat=True)
T0 = time.monotonic()
print("PY: starting, vector", getattr(vector, "__version__", "?"), flush=True)


def beat():
    while True:
        time.sleep(30)
        b = globals().get("bot")
        print(f"PY: {time.monotonic() - T0:.0f}s, native={getattr(b, 'native', None) is not None}, "
              f"ready={b.is_ready() if b else None}", flush=True)


import threading  # noqa: E402

threading.Thread(target=beat, daemon=True).start()
bot = Bot()
bot.failed = False
bot.run(os.environ["VECTOR_NSEC"])
sys.exit(1 if bot.failed else 0)
