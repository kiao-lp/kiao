"""Synthesize an approved input on a configured Azure Speech region."""
import base64
import os
import re
from xml.sax.saxutils import escape, quoteattr

from document import download


def run(action, config, _server):
    region, voice, language = config["region"], config["voice"], config["language"]
    if action != "synthesize" or not re.fullmatch(r"[a-z0-9]+", region) or not 1 <= len(config["text"].encode()) <= 5000:
        raise ValueError("unexpected speech request")
    ssml = ('<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" '
            f'xml:lang={quoteattr(language)}><voice name={quoteattr(voice)}>'
            f'{escape(config["text"])}</voice></speak>')
    audio = download(f"https://{region}.tts.speech.microsoft.com/cognitiveservices/v1", 160 << 10,
                     {"audio/mpeg"}, data=ssml.encode(), headers={
                         "Content-Type": "application/ssml+xml",
                         "Ocp-Apim-Subscription-Key": os.environ["AZURE_SPEECH_KEY"],
                         "X-Microsoft-OutputFormat": "audio-48khz-96kbitrate-mono-mp3",
                     })
    return {"voice": voice, "format": "mp3", "audio": base64.b64encode(audio).decode()}
