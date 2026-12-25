import base64
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
from xml.etree import ElementTree

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "provider"))
import adapter


class AzureSpeechAdapterTest(unittest.TestCase):
    def test_preserves_the_publication_audio_format(self):
        text = "Export prêt & vérifié."
        voice = "fr-FR-DeniseNeural"
        config = {"region": "francecentral", "language": "fr-FR", "voice": voice, "text": text}
        audio = b"mp3 fixture"
        with patch.dict(os.environ, {"AZURE_SPEECH_KEY": "fixture-key"}), patch.object(
            adapter, "download", return_value=audio
        ) as download:
            result = adapter.run("synthesize", config, None)

        url, limit, media_types = download.call_args.args
        request = download.call_args.kwargs
        self.assertEqual(url, "https://francecentral.tts.speech.microsoft.com/cognitiveservices/v1")
        self.assertEqual(limit, 160 << 10)
        self.assertEqual(media_types, {"audio/mpeg"})
        self.assertEqual(request["headers"]["X-Microsoft-OutputFormat"], "audio-48khz-96kbitrate-mono-mp3")
        message = ElementTree.fromstring(request["data"])
        self.assertEqual(message.attrib["{http://www.w3.org/XML/1998/namespace}lang"], "fr-FR")
        self.assertEqual(message[0].attrib["name"], voice)
        self.assertEqual(message[0].text, text)
        self.assertEqual(result, {"voice": voice, "format": "mp3", "audio": base64.b64encode(audio).decode()})


if __name__ == "__main__":
    unittest.main()
