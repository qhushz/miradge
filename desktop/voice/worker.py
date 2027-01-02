#!/usr/bin/env python
"""Private, on-device speech worker for MIRADGE Desktop.

The process communicates with Electron over newline-delimited JSON on stdin/stdout.
Audio is captured locally with PortAudio. Whisper and Vosk models are stored in the
user-data directory; no audio or transcript is uploaded by this worker.
"""
from __future__ import annotations
import argparse
from collections import deque
import json
from array import array
import os
import queue
import re
import shutil
import stat
import sys
import threading
import time
import urllib.request
import zipfile
from pathlib import Path
from typing import Any

SAMPLE_RATE = 16000
ALWAYS_LISTEN_LEVEL = 650  # int16 RMS; about 2% of full scale
WHISPER_REPO = "Systran/faster-whisper-base.en"
VOSK_URL = "https://alphacephei.com/vosk/models/vosk-model-small-en-us-0.15.zip"
MAX_CAPTURE_SECONDS = 90

def vosk_recognizer(model):
    import vosk
    return vosk.KaldiRecognizer(model, SAMPLE_RATE)


def emit(event: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(event, ensure_ascii=False) + "\n")
    sys.stdout.flush()

def format_dictation(text: str) -> str:
    value = re.sub(r"\s+", " ", str(text or "")).strip()
    replacements = [
        (r"\bnew line\b", "\n"), (r"\bnext line\b", "\n"),
        (r"\bnew paragraph\b", "\n\n"), (r"\bcomma\b", ","),
        (r"\bfull stop\b", "."), (r"\bperiod\b", "."),
        (r"\bquestion mark\b", "?"), (r"\bexclamation mark\b", "!"),
        (r"\bcolon\b", ":"), (r"\bsemicolon\b", ";"),
        (r"\bopen bracket\b", "("), (r"\bclose bracket\b", ")"),
        (r"\bopen quote\b", '"'), (r"\bclose quote\b", '"'),
    ]
    for pattern, replacement in replacements:
        value = re.sub(pattern, replacement, value, flags=re.IGNORECASE)
    value = re.sub(r"[ \t]+([,.;:!?])", r"\1", value)
    value = re.sub(r"([,.;:!?])(?=\S)", r"\1 ", value)
    value = re.sub(r" *\n *", "\n", value).strip()
    if value:
        value = "\n".join(line[:1].upper() + line[1:] for line in value.split("\n"))
        if value[-1] not in ".!?":
            value += "."
    return value

# "MIRADGE" is said like "mirage" and is not in the small speech model's vocabulary, so accept the
# spellings and near-misses the recogniser really produces ("hay", "hi", "my rage", "mira age").
WAKE_GREETINGS = ("hey", "hay", "hi", "hei", "okay hey")
WAKE_NAMES = ("miradge", "miradg", "mirage", "mirrage", "my rage", "mira age", "mirah", "miraj", "meeraj", "mira j")
# "Hey Mirage" works, and so does just "Mirage" as long as it opens the sentence ("a mirage in the desert" does not wake it).
WAKE_RE = re.compile(r"\b(?:" + "|".join(WAKE_GREETINGS) + r")\s+(?:" + "|".join(WAKE_NAMES) + r")\b|^(?:" + "|".join(WAKE_NAMES) + r")\b")
WAKE_GRAMMAR = sorted({g + " " + n for g in WAKE_GREETINGS for n in WAKE_NAMES if " " not in g} | set(WAKE_NAMES)) + ["[unk]"]


def is_wake_phrase(text: str) -> bool:
    normalized = re.sub(r"[^a-z ]", " ", str(text or "").lower())
    normalized = re.sub(r"\s+", " ", normalized).strip()
    return bool(WAKE_RE.search(normalized))


def strip_wake_prefix(text: str) -> str:
    return re.sub(
        r"^\s*(?:(?:okay|ok|so|please|yeah)\s*[,;:.!?-]?\s*)?(?:(?:" + "|".join(WAKE_GREETINGS) + r")\s+)?(?:" + "|".join(WAKE_NAMES) + r")\b[\s,:;.!?\-]*",
        "",
        str(text or ""),
        count=1,
        flags=re.IGNORECASE,
    ).strip()


def script_tokens(text: str) -> list[str]:
    return re.findall(r"[a-z0-9']+", str(text or "").lower())


def find_script_progress(script: list[str], spoken: list[str], current_index: int = 0) -> int:
    if not script or not spoken:
        return current_index
    lower_bound = max(0, current_index - 3)
    for size in range(min(8, len(spoken)), 1, -1):
        suffix = spoken[-size:]
        for start in range(lower_bound, len(script) - size + 1):
            if start + size > current_index and script[start:start + size] == suffix:
                return start + size
    return current_index


def safe_extract_zip(archive_path: Path, destination: Path) -> None:
    """Extract a downloaded archive while rejecting traversal and symlink entries."""
    destination.mkdir(parents=True, exist_ok=True)
    root = destination.resolve()
    with zipfile.ZipFile(archive_path) as package:
        for entry in package.infolist():
            target = (root / entry.filename).resolve()
            if target != root and root not in target.parents:
                raise RuntimeError("The downloaded model archive contains an unsafe path.")
            mode = (entry.external_attr >> 16) & 0o170000
            if stat.S_ISLNK(mode):
                raise RuntimeError("The downloaded model archive contains a symbolic link.")
        package.extractall(root)


class VoiceWorker:
    def __init__(self, model_root: Path):
        self.model_root = model_root
        self.whisper_dir = model_root / "whisper-base.en"
        self.vosk_dir = model_root / "vosk-model-small-en-us-0.15"
        self.whisper = None
        self.vosk_model = None
        self.hotkeys_enabled = False
        self.wake_enabled = False
        self.always_listen = False
        self.keyboard_hook = None
        self.pressed: set[str] = set()
        self.active_key: str | None = None
        self.capture_mode: str | None = None
        self.capture_stream = None
        self.capture_frames: list[Any] = []
        self.capture_lock = threading.RLock()
        self.transcription_lock = threading.Lock()
        self.capture_started = 0.0
        self.capture_auto_stop = False
        self.capture_voice_seen = False
        self.capture_last_voice_at = 0.0
        self.capture_strip_wake_prefix = False
        self.partial_queue: queue.Queue[bytes] | None = None
        self.wake_stop = threading.Event()
        self.wake_thread: threading.Thread | None = None
        self.wake_queue: queue.Queue[bytes] = queue.Queue(maxsize=40)
        self.wake_stream = None
        self.teleprompter_stream = None
        self.teleprompter_thread: threading.Thread | None = None
        self.teleprompter_queue: queue.Queue[bytes] = queue.Queue(maxsize=60)
        self.teleprompter_stop = threading.Event()
        self.teleprompter_active = False
        self.teleprompter_tokens: list[str] = []
        self.teleprompter_index = 0
        self.closing = False
        self.model_loading = False

    def status(self) -> dict[str, Any]:
        return {
            "installed": (self.whisper_dir / "model.bin").is_file(),
            "wakeWordInstalled": (self.vosk_dir / "am" / "final.mdl").is_file(),
            "hotkeysEnabled": self.hotkeys_enabled,
            "wakeWordEnabled": self.wake_enabled,
            "alwaysListen": self.always_listen and self.wake_enabled,
            "recording": self.capture_mode is not None or self.teleprompter_active,
            "teleprompterActive": self.teleprompter_active,
            "modelReady": self.whisper is not None,
            "state": "listening" if self.capture_mode or self.teleprompter_active or self.wake_enabled else ("thinking" if self.model_loading else "idle"),
        }

    def send_status(self, message: str | None = None) -> None:
        payload: dict[str, Any] = {"type": "status", "status": self.status()}
        if message:
            payload["message"] = message
        emit(payload)

    def ensure_audio_modules(self):
        import numpy as np
        import sounddevice as sd
        return np, sd

    def download_models(self) -> None:
        emit({"type": "status", "status": self.status(), "message": "Downloading offline speech models…"})
        try:
            from huggingface_hub import snapshot_download
            self.model_root.mkdir(parents=True, exist_ok=True)
            if not (self.whisper_dir / "model.bin").is_file():
                snapshot_download(
                    repo_id=WHISPER_REPO,
                    local_dir=str(self.whisper_dir),
                    allow_patterns=["config.json", "preprocessor_config.json", "model.bin", "tokenizer.json", "vocabulary.*"],
                )
            if not (self.vosk_dir / "am" / "final.mdl").is_file():
                archive = self.model_root / "vosk-model.zip"
                urllib.request.urlretrieve(VOSK_URL, archive)
                temporary = self.model_root / "vosk-extract"
                shutil.rmtree(temporary, ignore_errors=True)
                temporary.mkdir(parents=True, exist_ok=True)
                safe_extract_zip(archive, temporary)
                extracted = temporary / "vosk-model-small-en-us-0.15"
                if not (extracted / "am" / "final.mdl").is_file():
                    raise RuntimeError("The offline wake-word model download did not contain a valid model.")
                shutil.rmtree(self.vosk_dir, ignore_errors=True)
                shutil.move(str(extracted), str(self.vosk_dir))
                archive.unlink(missing_ok=True)
                shutil.rmtree(temporary, ignore_errors=True)
            self.send_status("Offline speech and Hey MIRADGE models are installed.")
        except Exception as exc:
            emit({"type": "error", "message": "Offline speech model download failed: " + str(exc)})
            self.send_status()
        finally:
            self.model_loading = False

    def ensure_whisper(self):
        if self.whisper is not None:
            return self.whisper
        with self.transcription_lock:
            if self.whisper is not None:
                return self.whisper
            if not (self.whisper_dir / "model.bin").is_file():
                raise RuntimeError("Download the offline speech model before using voice input.")
            from faster_whisper import WhisperModel
            emit({"type": "status", "status": self.status(), "message": "Loading the offline speech recognizer…"})
            self.model_loading = True
            try:
                self.whisper = WhisperModel(
                    str(self.whisper_dir), device="cpu", compute_type="int8",
                    cpu_threads=max(2, min(6, (os.cpu_count() or 4) - 1)), num_workers=1,
                )
            finally:
                self.model_loading = False
        self.send_status("Offline speech recognition is ready.")
        return self.whisper

    def ensure_vosk(self):
        if self.vosk_model is not None:
            return self.vosk_model
        if not (self.vosk_dir / "am" / "final.mdl").is_file():
            raise RuntimeError("Download the offline speech models to enable Hey MIRADGE.")
        import vosk
        vosk.SetLogLevel(-1)
        self.vosk_model = vosk.Model(str(self.vosk_dir))
        return self.vosk_model

    def pause_wakeword_for_capture(self) -> bool:
        resume_after_capture = self.wake_enabled
        thread = self.wake_thread
        if not resume_after_capture and not (thread and thread.is_alive()):
            return True
        self.wake_enabled = False
        self.wake_stop.set()
        stream = self.wake_stream
        self.wake_stream = None
        if stream:
            try:
                stream.stop()
                stream.close()
            except Exception:
                pass
        if thread and thread is not threading.current_thread():
            thread.join(timeout=2.5)
            if thread.is_alive():
                emit({"type": "error", "message": "The Hey MIRADGE listener is still stopping. Try the voice shortcut again in a moment."})
                self.send_status()
                return False
        self.wake_enabled = resume_after_capture
        return True

    def start_capture(self, mode: str, auto_stop: bool = False, pre_roll: list[bytes] | None = None, strip_wake_phrase: bool = False) -> None:
        if mode not in ("command", "dictate"):
            emit({"type": "error", "message": "Unsupported voice capture mode."})
            return
        if not self.pause_wakeword_for_capture():
            return
        if self.teleprompter_active or (self.teleprompter_thread and self.teleprompter_thread.is_alive()):
            if not self.stop_teleprompter():
                emit({"type": "error", "message": "The teleprompter is still releasing the microphone. Try again in a moment."})
                return
        with self.capture_lock:
            if self.capture_mode:
                return
            try:
                np, sd = self.ensure_audio_modules()
                self.capture_frames = []
                self.capture_mode = mode
                self.capture_started = time.monotonic()
                self.capture_strip_wake_prefix = bool(strip_wake_phrase)
                self.capture_auto_stop = bool(auto_stop)
                self.capture_voice_seen = False
                self.capture_last_voice_at = self.capture_started
                self.partial_queue = None
                if mode == "command":
                    try:
                        recognizer = vosk_recognizer(self.ensure_vosk())
                        self.partial_queue = queue.Queue(maxsize=200)
                        threading.Thread(target=self.partial_loop, args=(recognizer, self.partial_queue, mode), daemon=True).start()
                    except Exception:
                        self.partial_queue = None  # no streaming preview; the full transcript still works
                for audio_chunk in (pre_roll or []):
                    if self.partial_queue is not None:
                        try: self.partial_queue.put_nowait(audio_chunk)
                        except queue.Full: pass
                    samples = np.frombuffer(audio_chunk, dtype=np.int16).astype(np.float32) / 32768.0
                    if samples.size:
                        self.capture_frames.append(samples.reshape(-1, 1))
                        level = float((samples * samples).mean()) ** 0.5
                        if level >= 0.010:
                            self.capture_voice_seen = True
                            self.capture_last_voice_at = time.monotonic()
                def audio_callback(indata, frames, time_info, status):
                    if status:
                        emit({"type": "audio-warning", "message": str(status)})
                    with self.capture_lock:
                        if self.capture_mode and time.monotonic() - self.capture_started < MAX_CAPTURE_SECONDS:
                            self.capture_frames.append(indata.copy())
                            if self.partial_queue is not None:
                                try: self.partial_queue.put_nowait((np.clip(indata, -1.0, 1.0) * 32767).astype(np.int16).tobytes())
                                except queue.Full: pass
                            level = float((indata * indata).mean()) ** 0.5
                            if level >= 0.010:
                                self.capture_voice_seen = True
                                self.capture_last_voice_at = time.monotonic()
                self.capture_stream = sd.InputStream(
                    samplerate=SAMPLE_RATE, channels=1, dtype="float32",
                    blocksize=1600, callback=audio_callback,
                )
                self.capture_stream.start()
                emit({"type": "capture-started", "mode": mode})
                self.send_status("Listening on this device. Audio stays local.")
                if self.capture_auto_stop:
                    threading.Thread(target=self.auto_stop_capture, args=(mode,), daemon=True).start()
            except Exception as exc:
                self.capture_mode = None
                if self.capture_stream:
                    try: self.capture_stream.close()
                    except Exception: pass
                self.capture_stream = None
                emit({"type": "error", "message": "Could not start the microphone: " + str(exc)})
                self.send_status()
                self.resume_wakeword()

    def partial_loop(self, recognizer, audio_queue, mode: str) -> None:
        # Live words while the user is still talking, so simple commands can start before they finish.
        last = ""
        while not self.closing:
            with self.capture_lock:
                if self.capture_mode != mode or self.partial_queue is not audio_queue:
                    return
            try:
                data = audio_queue.get(timeout=0.1)
            except queue.Empty:
                continue
            try:
                if recognizer.AcceptWaveform(data):
                    text = str(json.loads(recognizer.Result()).get("text", "")).strip()
                else:
                    text = str(json.loads(recognizer.PartialResult()).get("partial", "")).strip()
            except Exception:
                return
            if text and text != last:
                last = text
                emit({"type": "partial", "text": text})

    def cancel_capture(self) -> None:
        # The command was already handled from the live words: drop the recording instead of transcribing it.
        with self.capture_lock:
            if not self.capture_mode:
                return
            self.capture_mode = None
            self.capture_auto_stop = False
            self.capture_strip_wake_prefix = False
            stream = self.capture_stream
            self.capture_stream = None
            self.capture_frames = []
            self.partial_queue = None
        try:
            if stream:
                stream.stop()
                stream.close()
        except Exception:
            pass
        self.send_status()
        self.resume_wakeword()

    def auto_stop_capture(self, mode: str) -> None:
        while not self.closing:
            time.sleep(0.15)
            with self.capture_lock:
                if self.capture_mode != mode or not self.capture_auto_stop:
                    return
                elapsed = time.monotonic() - self.capture_started
                speech_idle = time.monotonic() - self.capture_last_voice_at
                should_stop = elapsed >= MAX_CAPTURE_SECONDS or (self.capture_voice_seen and speech_idle >= 0.9) or (not self.capture_voice_seen and elapsed >= 7.0)
            if should_stop:
                self.stop_capture()
                return

    def stop_capture(self) -> None:
        with self.capture_lock:
            if not self.capture_mode:
                return
            mode = self.capture_mode
            self.capture_mode = None
            self.capture_auto_stop = False
            strip_wake_phrase = self.capture_strip_wake_prefix
            self.capture_strip_wake_prefix = False
            stream = self.capture_stream
            self.capture_stream = None
            frames = self.capture_frames
            self.capture_frames = []
        try:
            if stream:
                stream.stop()
                stream.close()
        except Exception:
            pass
        if not frames:
            emit({"type": "error", "message": "No speech was captured. Check the selected microphone and try again."})
            self.send_status()
            self.resume_wakeword()
            return
        self.model_loading = True
        self.send_status("Transcribing locally…")
        threading.Thread(target=self.transcribe, args=(mode, frames, strip_wake_phrase), daemon=True).start()

    def transcribe(self, mode: str, frames: list[Any], strip_wake_phrase: bool = False) -> None:
        try:
            np, _sd = self.ensure_audio_modules()
            audio = np.concatenate(frames, axis=0).reshape(-1)
            if len(audio) < int(SAMPLE_RATE * 0.25):
                raise RuntimeError("That recording was too short. Hold the key a little longer.")
            audio = audio[: SAMPLE_RATE * MAX_CAPTURE_SECONDS].astype(np.float32, copy=False)
            model = self.ensure_whisper()
            segments, _info = model.transcribe(
                audio, language="en", beam_size=1, vad_filter=True,
                condition_on_previous_text=False, without_timestamps=True,
            )
            text = " ".join(segment.text.strip() for segment in segments).strip()
            if mode == "command" and strip_wake_phrase:
                text = strip_wake_prefix(text)
            if not text:
                emit({"type": "error", "message": "I couldn't hear clear speech. Please try again."})
                return
            if mode == "dictate":
                text = format_dictation(text)
                import keyboard
                keyboard.write(text + " ", delay=0.001)
                emit({"type": "dictated", "text": text})
            else:
                emit({"type": "transcript", "mode": "command", "text": text})
            self.send_status("Offline transcription complete.")
        except Exception as exc:
            emit({"type": "error", "message": "Offline transcription failed: " + str(exc)})
            self.send_status()
        finally:
            self.model_loading = False
            self.resume_wakeword()

    def enable_hotkeys(self) -> None:
        if self.hotkeys_enabled:
            self.send_status("Global voice shortcuts are already enabled.")
            return
        import keyboard
        self.keyboard_hook = keyboard.hook(self.on_key_event, suppress=False)
        self.hotkeys_enabled = True
        self.send_status("Hold Right Ctrl to speak a command. Hold Right Alt to dictate into the focused app.")

    def disable_hotkeys(self) -> None:
        self.hotkeys_enabled = False
        if self.keyboard_hook:
            try:
                import keyboard
                keyboard.unhook(self.keyboard_hook)
            except Exception:
                pass
            self.keyboard_hook = None
        if self.active_key:
            self.active_key = None
            self.stop_capture()
        self.send_status("Global voice shortcuts are disabled.")

    def on_key_event(self, event) -> None:
        if not self.hotkeys_enabled or self.closing or self.teleprompter_active:
            return
        name = str(getattr(event, "name", "") or "").lower()
        if name not in ("right ctrl", "right alt", "alt gr"):
            return
        kind = getattr(event, "event_type", "")
        if kind == "down":
            if name in self.pressed:
                return
            self.pressed.add(name)
            if self.active_key is None:
                self.active_key = name
                self.start_capture("dictate" if name in ("right alt", "alt gr") else "command")
        elif kind == "up":
            self.pressed.discard(name)
            if self.active_key == name:
                self.active_key = None
                self.stop_capture()

    def start_teleprompter(self, script: str) -> None:
        if self.teleprompter_active or (self.teleprompter_thread and self.teleprompter_thread.is_alive()):
            emit({"type": "error", "message": "The teleprompter is already following speech or still shutting down."})
            return
        if self.capture_mode:
            emit({"type": "error", "message": "Stop voice capture before starting the teleprompter."})
            return
        if self.wake_enabled and not self.stop_wakeword():
            emit({"type": "error", "message": "Hey MIRADGE is still closing the microphone. Start the teleprompter again in a moment."})
            return
        tokens = script_tokens(script)
        if len(tokens) < 4:
            emit({"type": "error", "message": "Paste a script with at least four words before starting the teleprompter."})
            return
        self.teleprompter_tokens = tokens
        self.teleprompter_index = 0
        self.teleprompter_active = True
        self.teleprompter_stop.clear()
        self.teleprompter_queue = queue.Queue(maxsize=60)
        self.teleprompter_thread = threading.Thread(target=self.teleprompter_loop, daemon=True)
        self.teleprompter_thread.start()

    def teleprompter_loop(self) -> None:
        try:
            import sounddevice as sd
            import vosk
            model = self.ensure_vosk()
            recognizer = vosk.KaldiRecognizer(model, SAMPLE_RATE)
            def audio_callback(indata, frames, time_info, status):
                try:
                    self.teleprompter_queue.put_nowait(bytes(indata))
                except queue.Full:
                    pass
            stream = sd.RawInputStream(
                samplerate=SAMPLE_RATE, blocksize=4000, dtype="int16",
                channels=1, callback=audio_callback,
            )
            self.teleprompter_stream = stream
            stream.start()
            emit({"type": "teleprompter-started"})
            self.send_status("Teleprompter is following your speech locally.")
            while self.teleprompter_active and not self.teleprompter_stop.is_set():
                try:
                    chunk = self.teleprompter_queue.get(timeout=0.25)
                except queue.Empty:
                    continue
                if recognizer.AcceptWaveform(chunk):
                    try:
                        recognized = json.loads(recognizer.Result()).get("text", "")
                    except Exception:
                        recognized = ""
                else:
                    try:
                        recognized = json.loads(recognizer.PartialResult()).get("partial", "")
                    except Exception:
                        recognized = ""
                progress = find_script_progress(self.teleprompter_tokens, script_tokens(recognized), self.teleprompter_index)
                if progress > self.teleprompter_index:
                    self.teleprompter_index = progress
                    emit({
                        "type": "teleprompter-progress",
                        "wordIndex": progress,
                        "totalWords": len(self.teleprompter_tokens),
                        "progress": round(progress / max(1, len(self.teleprompter_tokens)) * 100),
                    })
        except Exception as exc:
            emit({"type": "error", "message": "Teleprompter speech tracking failed: " + str(exc)})
        finally:
            if self.teleprompter_stream:
                try:
                    self.teleprompter_stream.stop()
                    self.teleprompter_stream.close()
                except Exception:
                    pass
                self.teleprompter_stream = None
            self.teleprompter_active = False
            if self.teleprompter_thread is threading.current_thread():
                self.teleprompter_thread = None
            self.send_status("Teleprompter speech tracking stopped.")

    def stop_teleprompter(self) -> bool:
        self.teleprompter_active = False
        self.teleprompter_stop.set()
        stream = self.teleprompter_stream
        self.teleprompter_stream = None
        if stream:
            try:
                stream.stop()
                stream.close()
            except Exception:
                pass
        thread = self.teleprompter_thread
        if thread and thread is not threading.current_thread():
            thread.join(timeout=2.5)
            if thread.is_alive():
                self.send_status("Teleprompter is still closing the microphone.")
                return False
        self.send_status("Teleprompter stopped.")
        return True

    def start_wakeword(self) -> None:
        if self.wake_thread and self.wake_thread.is_alive():
            emit({"type": "error", "message": "The previous Hey MIRADGE listener is still stopping. Try again in a moment."})
            return
        if self.teleprompter_active:
            emit({"type": "error", "message": "Stop the teleprompter before enabling the Hey MIRADGE listener."})
            return
        if self.wake_enabled:
            self.send_status("Hey MIRADGE listening is already enabled.")
            return
        self.wake_enabled = True
        self.wake_stop.clear()
        self.wake_queue = queue.Queue(maxsize=40)
        self.wake_thread = threading.Thread(target=self.wake_loop, daemon=True)
        self.wake_thread.start()

    def stop_wakeword(self) -> bool:
        self.wake_enabled = False
        self.wake_stop.set()
        stream = self.wake_stream
        self.wake_stream = None
        if stream:
            try:
                stream.stop()
                stream.close()
            except Exception:
                pass
        thread = self.wake_thread
        if thread and thread is not threading.current_thread():
            thread.join(timeout=2.5)
            if thread.is_alive():
                self.send_status("Hey MIRADGE is still closing the microphone.")
                return False
        self.send_status("Hey MIRADGE wake-word listening is off.")
        return True

    def wake_loop(self) -> None:
        try:
            import sounddevice as sd
            import vosk
            model = self.ensure_vosk()
            recognizer = vosk.KaldiRecognizer(model, SAMPLE_RATE, json.dumps(WAKE_GRAMMAR))
            def audio_callback(indata, frames, time_info, status):
                try: self.wake_queue.put_nowait(bytes(indata))
                except queue.Full: pass
            stream = sd.RawInputStream(
                samplerate=SAMPLE_RATE, blocksize=4000, dtype="int16",
                channels=1, callback=audio_callback,
            )
            self.wake_stream = stream
            stream.start()
            recent_chunks: deque[bytes] = deque(maxlen=8)
            last_heard, last_heard_at = "", 0.0
            loud_chunks = 0
            self.send_status("Hey MIRADGE is listening locally for the wake phrase.")
            while self.wake_enabled and not self.wake_stop.is_set():
                try: chunk = self.wake_queue.get(timeout=0.25)
                except queue.Empty: continue
                recent_chunks.append(chunk)
                recognized = ""
                if recognizer.AcceptWaveform(chunk):
                    try: recognized = json.loads(recognizer.Result()).get("text", "")
                    except Exception: recognized = ""
                else:
                    try: recognized = json.loads(recognizer.PartialResult()).get("partial", "")
                    except Exception: recognized = ""
                heard = re.sub(r"\s*\[unk\]\s*", " ", recognized).strip()
                if heard and heard != last_heard and time.monotonic() - last_heard_at > 1.0:
                    last_heard, last_heard_at = heard, time.monotonic()
                    self.send_status("Hey MIRADGE is listening. Last heard: “" + heard[:60] + "”")
                # Always-listening: speech itself starts a capture (needs two loud chunks in a row, so clicks and
                # knocks do not trigger it). Whether MIRADGE answers is decided later from what was said.
                loud = False
                if self.always_listen:
                    samples = array("h", chunk)
                    if len(samples):
                        loud = (sum(x * x for x in samples) / len(samples)) ** 0.5 >= ALWAYS_LISTEN_LEVEL
                loud_chunks = loud_chunks + 1 if loud else 0
                started_by_speech = self.always_listen and loud_chunks >= 2 and not is_wake_phrase(recognized)
                if is_wake_phrase(recognized) or started_by_speech:
                    loud_chunks = 0
                    emit({"type": "wakeword", "text": recognized, "always": bool(started_by_speech)})
                    self.send_status("Wake phrase heard. Listening for your command…")
                    try:
                        stream.stop()
                        stream.close()
                    except Exception: pass
                    self.wake_stream = None
                    # Retain the wake phrase and a short lead-in plus queued audio so
                    # "Hey MIRADGE, open Chrome" survives the microphone stream hand-off.
                    pre_roll = list(recent_chunks)
                    while len(pre_roll) < 48:
                        try:
                            pre_roll.append(self.wake_queue.get_nowait())
                        except queue.Empty:
                            break
                    self.start_capture("command", auto_stop=True, pre_roll=pre_roll, strip_wake_phrase=True)
                    break
        except Exception as exc:
            self.wake_enabled = False
            emit({"type": "error", "message": "Hey MIRADGE wake-word listener failed: " + str(exc)})
            self.send_status()
        finally:
            if self.wake_stream:
                try:
                    self.wake_stream.stop()
                    self.wake_stream.close()
                except Exception: pass
                self.wake_stream = None
            if self.wake_thread is threading.current_thread():
                self.wake_thread = None
            if self.wake_enabled and not self.closing and not self.capture_mode and not self.teleprompter_active:
                self.resume_wakeword()

    def resume_wakeword(self) -> None:
        if self.wake_enabled and not self.closing and not self.capture_mode and not self.teleprompter_active:
            if self.wake_thread and self.wake_thread.is_alive():
                return
            self.wake_stop.clear()
            self.wake_queue = queue.Queue(maxsize=40)
            thread = threading.Thread(target=self.wake_loop, daemon=True)
            self.wake_thread = thread
            thread.start()

    def command(self, payload: dict[str, Any]) -> None:
        kind = payload.get("type")
        if kind == "download":
            if self.model_loading:
                emit({"type": "error", "message": "Offline speech setup is already running."})
                return
            self.model_loading = True
            threading.Thread(target=self.download_models, daemon=True).start()
        elif kind == "enable-hotkeys": self.enable_hotkeys()
        elif kind == "disable-hotkeys": self.disable_hotkeys()
        elif kind == "start-wakeword": self.start_wakeword()
        elif kind == "start-teleprompter": self.start_teleprompter(str(payload.get("script", "")))
        elif kind == "stop-teleprompter": self.stop_teleprompter()
        elif kind == "stop-wakeword": self.stop_wakeword()
        elif kind == "set-always":
            self.always_listen = bool(payload.get("enabled"))
            self.send_status("Always-listening is " + ("on." if self.always_listen else "off."))
        elif kind == "start-capture": self.start_capture(str(payload.get("mode", "command")))
        elif kind == "stop-capture": self.stop_capture()
        elif kind == "cancel-capture": self.cancel_capture()
        elif kind == "status": self.send_status()
        elif kind == "shutdown":
            self.closing = True
            self.disable_hotkeys()
            self.stop_wakeword()
            self.stop_teleprompter()
            self.stop_capture()

    def run(self) -> None:
        self.send_status("Offline voice engine ready. Audio is not sent to a server.")
        for line in sys.stdin:
            if self.closing:
                break
            try:
                payload = json.loads(line)
                if isinstance(payload, dict):
                    self.command(payload)
            except Exception as exc:
                emit({"type": "error", "message": "Voice command failed: " + str(exc)})
        self.closing = True
        self.disable_hotkeys()
        self.stop_wakeword()
        self.stop_teleprompter()
        self.stop_capture()

def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model-dir", required=True)
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test:
        import numpy
        import sounddevice
        import keyboard
        import vosk
        import faster_whisper
        import huggingface_hub
        emit({"type": "self-test", "ok": True, "packages": ["numpy", "sounddevice", "keyboard", "vosk", "faster-whisper", "huggingface-hub"]})
        return
    VoiceWorker(Path(args.model_dir)).run()

if __name__ == "__main__":
    main()
