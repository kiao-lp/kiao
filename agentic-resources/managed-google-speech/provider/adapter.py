"""Synthesize an approved input with Google Cloud credentials at the owner service."""
import base64


def run(action, config, _server):
    if action != "synthesize" or not 1 <= len(config["text"].encode()) <= 5000:
        raise ValueError("unexpected speech request")
    from google.cloud import texttospeech

    voice = config["voice"]
    response = texttospeech.TextToSpeechClient().synthesize_speech(
        input=texttospeech.SynthesisInput(text=config["text"]),
        voice=texttospeech.VoiceSelectionParams(language_code=config["language"], name=voice),
        audio_config=texttospeech.AudioConfig(audio_encoding=texttospeech.AudioEncoding.MP3),
        retry=None, timeout=8,
    )
    if len(response.audio_content) > 160 << 10:
        raise ValueError("audio too large")
    return {"voice": voice, "format": "mp3", "audio": base64.b64encode(response.audio_content).decode()}
