# /// script
# requires-python = ">=3.10"
# dependencies = ["yt-dlp[default]>=2026.8.26", "faster-whisper==1.2.1", "av<19"]
# ///
"""Download a single YouTube audio track and transcribe it locally."""
import argparse
import os
from pathlib import Path
import re
import subprocess
import sys
from tempfile import NamedTemporaryFile, TemporaryDirectory
from urllib.parse import parse_qs, urlparse


def youtube_id(url):
    parsed = urlparse(url)
    path = parsed.path.strip("/").split("/")
    host = parsed.hostname
    video_id = None
    if parsed.scheme in {"https", "http"}:
        if host == "youtu.be" and len(path) == 1:
            video_id = path[0]
        elif host in {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"}:
            if path == ["watch"]:
                video_id = parse_qs(parsed.query).get("v", [None])[0]
            elif len(path) == 2 and path[0] in {"shorts", "live", "embed"}:
                video_id = path[1]
    if video_id is None or not re.fullmatch(r"[A-Za-z0-9_-]{11}", video_id):
        raise argparse.ArgumentTypeError("Expected a YouTube video URL.")
    return video_id


def download_audio(url, directory):
    command = [
        sys.executable, "-m", "yt_dlp", "--ignore-config", "--no-playlist",
        "--js-runtimes", "node", "--format", "bestaudio/best",
        "--print", "after_move:filepath", "--output", str(directory / "audio.%(ext)s"),
        "--", url,
    ]
    result = subprocess.run(command, stdout=subprocess.PIPE, text=True, check=True)
    return Path(result.stdout.strip())


def transcribe(audio, destination, url, language):
    from faster_whisper import WhisperModel

    model_name = "small.en" if language == "en" else "small"
    model = WhisperModel(
        model_name, device="cpu", compute_type="int8", cpu_threads=min(8, os.cpu_count() or 1)
    )
    segments, info = model.transcribe(
        str(audio), language=None if language == "auto" else language, beam_size=5, vad_filter=True
    )
    with destination.open("w", encoding="utf-8") as output:
        print(f"Source: {url}\nLocal speech recognition: Faster-Whisper {model_name} ({info.language})", file=output)
        print("Timestamps are approximate. Automatic recognition errors are possible.\n", file=output)
        for segment in segments:
            minutes, seconds = divmod(int(segment.start), 60)
            print(f"[{minutes:02d}:{seconds:02d}] {segment.text.strip()}", file=output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url", type=youtube_id, metavar="YOUTUBE_URL")
    parser.add_argument("--language", default="en", help="Spoken language code or 'auto' (default: en).")
    parser.add_argument("--output", type=Path, help="Destination for the timestamped transcript.")
    parser.add_argument("--refresh", action="store_true", help="Regenerate a cached transcript.")
    args = parser.parse_args()
    language = args.language.lower()
    if language != "auto" and not re.fullmatch(r"[a-z]{2,3}", language):
        parser.error("--language must be a language code or 'auto'.")

    url = f"https://www.youtube.com/watch?v={args.url}"
    cache = Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache") / "youtube-transcripts"
    destination = args.output or cache / f"{args.url}.{language}.txt"
    destination = destination.expanduser().resolve()
    if args.output is None and destination.is_file() and not args.refresh:
        print(destination)
        return 0

    scratch = None
    try:
        with TemporaryDirectory(prefix="youtube-audio-") as directory:
            print("Downloading YouTube audio…", file=sys.stderr)
            audio = download_audio(url, Path(directory))
            print("Transcribing audio locally…", file=sys.stderr)
            destination.parent.mkdir(parents=True, exist_ok=True)
            with NamedTemporaryFile(dir=destination.parent, delete=False) as placeholder:
                scratch = Path(placeholder.name)
            transcribe(audio, scratch, url, language)
            scratch.replace(destination)
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as error:
        print(f"Transcription failed: {error}", file=sys.stderr)
        return 1
    finally:
        if scratch is not None:
            scratch.unlink(missing_ok=True)

    print(destination)
    return 0


if __name__ == "__main__":
    sys.exit(main())
