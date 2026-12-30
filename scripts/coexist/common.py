"""只接受本轮评估过的输入；新版本需要单独复核差异与来源。"""
import hashlib
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
OUT = REPO / 'output/coexist'
SOURCE = REPO / 'output/companion-shell/review'
LAB = REPO / 'output/harmony-lab-20261221'
BUNDLE = SOURCE / 'rootfs-741.bundle'
MANIFEST = SOURCE / 'manifest-741.json'
OUT.mkdir(exist_ok=True, parents=True)


def require(ok, message):
    if not ok:
        raise ValueError(message)


def sha(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def check(path, expected):
    require(sha(path) == expected, '输入摘要不符：' + path.name)
    return path


def save(path, data):
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + '\n', encoding='utf8')


def source():
    check(MANIFEST, 'b0f8942d09772f67841aefb9994682e26b8fbfbc77926e67ffbf8acb2d8d4788')
    data = json.loads(MANIFEST.read_bytes())
    check(BUNDLE, data['rootfs']['sha256'])
    return data
