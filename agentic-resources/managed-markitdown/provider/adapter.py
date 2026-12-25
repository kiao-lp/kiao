"""Convert an approved remote document or a file already mounted in the caller."""
from io import BytesIO
from pathlib import Path

from document import download
from markitdown import MarkItDown, StreamInfo


def convert(source, extension):
    return MarkItDown(enable_plugins=False).convert_stream(
        source, stream_info=StreamInfo(extension=extension)).text_content


def run(action, config, _server):
    if action != "convert":
        raise ValueError("unknown action")
    data = download(config["url"], 8 << 20, set(config["mediaTypes"]))
    return {"markdown": convert(BytesIO(data), config["extension"])}


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path)
    args = parser.parse_args()
    with args.file.open("rb") as stream:
        print(convert(stream, args.file.suffix))
