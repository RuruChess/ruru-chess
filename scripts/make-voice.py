"""
The voice that says the moves (src/web/speech.ts): every phrase of the game, said once by Kokoro-82M (Apache-2.0,
https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX) and written one after the other in public/voice/moves.mp3,
with the place of each one in moves.json.

Usage: python scripts/make-voice.py <folder of Kokoro: onnx/model.onnx, tokenizer.json, voices/> [voice]
Needs numpy, onnxruntime and ffmpeg.
"""
import json
import os
import re
import subprocess
import sys

import numpy as np
import onnxruntime as ort

RATE = 24000
LETTERS = dict(a='ˈA', b='bˈi', c='sˈi', d='dˈi', e='ˈi', f='ˈɛf', g='ʤˈi', h='ˈAʧ')
DIGITS = dict(zip('12345678', ['wˈʌn', 'tˈu', 'θɹˈi', 'fˈɔɹ', 'fˈIv', 'sˈɪks', 'sˈɛvən', 'ˈAt']))
PIECES = dict(N='knight', B='bishop', R='rook', Q='queen', K='king')
WORDS = dict(
    knight='nˈIt', bishop='bˈɪʃəp', rook='ɹˈʊk', queen='kwˈin', king='kˈɪŋ', takes='tˈAks', to='tə', check='ʧˈɛk', checkmate='ʧˈɛkmˌAt',
    castles='kˈæsᵊlz', kingside='kˈɪŋsˌId', queenside='kwˈinsˌId', promotes='pɹəmˈOts', did='dˈɪd', you='ju', mean='mˈin', say='sˈA',
    yes='jˈɛs', no='nˈO', one='wˈʌn', two='tˈu', three='θɹˈi', moves='mˈuvz', yet='jˈɛt', it='ɪt', its='ɪts', move='mˈuv', now='nˈW',
    taken='tˈAkən', back='bˈæk', again='əɡˈɛn', cancelled='kˈænsᵊld', catch='kˈæʧ', that='ðˈæt', your='jʊɹ',
    **{'is': 'ɪz', 'or': 'ɔɹ', 'not': 'nˈɑt', "didn't": 'dˈɪdᵊnt'},
)
FILES, RANKS = 'abcdefgh', '12345678'
SQUARES = [f + r for f in FILES for r in RANKS]


def phrases() -> dict[str, str]:
    """name in moves.json -> what is said. A move is put together from these: the longest that exists."""
    p = {}
    for s in SQUARES:
        p[s] = f'{s}.'
        for k, piece in PIECES.items():
            p[k + s] = f'{piece} {s}.'
            p[f'{k}x{s}'] = f'{piece} takes {s}.'
    for i, f in enumerate(FILES):
        for g in FILES[max(0, i - 1):i] + FILES[i + 1:i + 2]:
            for r in RANKS:
                p[f'{f}x{g}{r}'] = f'{f} takes {g}{r}.'
    # when two of them can go there: "knight b to" + "d7"
    for k in 'NBRQ':
        for c in FILES + RANKS:
            p[f'{k}{c}-'] = f'{PIECES[k]} {c} to,'
            p[f'{k}{c}x'] = f'{PIECES[k]} {c} takes,'
    for k, piece in PIECES.items():
        p[f'{k}-'] = f'{piece},'
        if k != 'K':
            p[f'={k}'] = f'promotes to {piece}.'
    p.update({'-': 'to,', 'x': 'takes,', '+': 'check.', '#': 'checkmate.', 'O-O': 'castles kingside.', 'O-O-O': 'castles queenside.'})
    p.update({'mean': 'did you mean,', 'or': 'or,', 'yes-no': 'say yes or no.', 'one-two': 'say one, or two.', 'one-two-three': 'say one, two, or three.'})
    p.update({'no-moves': 'no moves yet.', 'not-now': 'it is not your move now.', 'back': 'taken back.', 'back-again': 'taken back. say it again.'})
    p.update({'cancelled': 'cancelled.', 'again': "didn't catch that. say again."})
    # said in one breath, these three sound like a3 and a8
    for k in ('Ke3', 'Ke8', 'Qe3'):
        p[k] = p[k].replace(' ', ', ')
    return p


def phonemes(text: str) -> str:
    out = []
    for w in re.findall(r"[a-z']+|[1-8]|[.,]", re.sub(r'\b([a-h])([1-8])\b', r'\1 \2', text)):
        if w in '.,':
            out[-1] += w
        else:
            out.append(LETTERS.get(w) or DIGITS.get(w) or WORDS[w])
    # "to" before a vowel
    return re.sub(r'tə (?=ˈ[Aiɛ])', 'tʊ ', ' '.join(out))


class Kokoro:
    def __init__(self, folder: str, voice: str, threads: int = 4):
        o = ort.SessionOptions()
        o.intra_op_num_threads = threads
        self.net = ort.InferenceSession(f'{folder}/onnx/model.onnx', o, providers=['CPUExecutionProvider'])
        self.signs = json.load(open(f'{folder}/tokenizer.json', encoding='utf8'))['model']['vocab']
        self.style = np.fromfile(f'{folder}/voices/{voice}.bin', dtype='f4').reshape(-1, 1, 256)

    def say(self, text: str, speed: float = 1.0) -> np.ndarray:
        ids = [self.signs[c] for c in phonemes(text)]
        x = self.net.run(None, dict(input_ids=[[0, *ids, 0]], style=self.style[len(ids)], speed=np.array([speed], 'f4')))[0].reshape(-1)
        # only the voice: a breath before it and its end
        loud = np.flatnonzero(np.abs(x) > 0.015 * np.abs(x).max())
        x = x[max(0, loud[0] - RATE // 50): loud[-1] + RATE // 25].copy()
        n = RATE // 200
        x[:n] *= np.linspace(0, 1, n)
        x[-n * 4:] *= np.linspace(1, 0, n * 4)
        return x


def even(clips: dict[str, np.ndarray]) -> None:
    """all equally loud"""
    power = {k: np.sqrt(np.mean(np.sort(x**2)[-len(x) // 2:])) for k, x in clips.items()}
    level = float(np.median(list(power.values())))
    for k, x in clips.items():
        x *= level / power[k]
    top = max(np.abs(x).max() for x in clips.values())
    for x in clips.values():
        x *= 0.89 / top


def mp3(x: np.ndarray) -> bytes:
    cmd = ['ffmpeg', '-v', 'error', '-f', 'f32le', '-ar', str(RATE), '-ac', '1', '-i', 'pipe:0', '-c:a', 'libmp3lame', '-b:a', '40k', '-map_metadata', '-1', '-id3v2_version', '0', '-f', 'mp3', 'pipe:1']
    return subprocess.run(cmd, input=x.astype('<f4').tobytes(), capture_output=True, check=True).stdout


if __name__ == '__main__':
    voice = sys.argv[2] if len(sys.argv) > 2 else 'af_heart'
    k = Kokoro(sys.argv[1], voice)
    clips = {name: k.say(text) for name, text in phrases().items()}
    even(clips)
    out = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'public', 'voice')
    os.makedirs(out, exist_ok=True)
    data, places = b'', {}
    for name, x in clips.items():
        b = mp3(x)
        places[name] = [len(data), len(b)]
        data += b
    open(f'{out}/moves.mp3', 'wb').write(data)
    json.dump(dict(voice=f'Kokoro-82M {voice}', clips=places), open(f'{out}/moves.json', 'w', newline='\n'), separators=(',', ':'))
    print(len(clips), 'phrases,', round(sum(map(len, clips.values())) / RATE), 'seconds,', len(data), 'bytes')
