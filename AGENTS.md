# YouTube links

When the user pastes a YouTube video URL by itself or asks what a linked video
says, use the workspace transcription tool before answering.

```sh
uv run tools/youtube-transcribe.py 'https://youtu.be/VIDEO_ID'
```

Use the transcript path printed on stdout. Read the transcript and answer the
user's question from the spoken content. Use timestamps for references to
specific sections. The tool processes the audio locally with Faster-Whisper.
For speech in another language, pass `--language auto` or the language code.
Report any download or recognition failure if it prevents answering.

The command requires `uv` and Node.js. It downloads the model on first use
and caches transcripts under `$XDG_CACHE_HOME/youtube-transcripts` (normally
`~/.cache/youtube-transcripts`). Use `--refresh` to regenerate a transcript
or `--output FILE` to write to a specific location.
