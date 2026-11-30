"""Read only the bounded tail of the terminal owned by the task."""
import codecs
import json
from pathlib import Path
import pyte

log = Path('/run/desktop/terminal.log')
screen = pyte.Screen(100, 32)
if log.exists():
    with log.open('rb') as stream:
        stream.seek(max(0, log.stat().st_size - 65536))
        cursor = codecs.getincrementaldecoder('utf-8')('replace')
        pyte.Stream(screen).feed(cursor.decode(stream.read(65536), final=True))
print(json.dumps({'source': 'pty', 'view': '\n'.join(f'{i} line {line.rstrip()}'
                  for i, line in enumerate(screen.display, 1) if line.strip())}))
