"""把 DeepSeek Harness 桌面端自带的运行时依赖（@deepseek-ai/*、cordis 等）解到本项目的 node_modules。

仅用于开发测试：让 `npm test` 能对着真实的 dsh-llm / dsh-session-title / cordis 运行插件，
而不是只测假对象。安装插件本身不需要它。

用法：
    python scripts/extract-runtime.py "/Applications/DeepSeek Harness.app"
    python scripts/extract-runtime.py "D:\\DeepSeek Harness"

asar 在 macOS 上位于 Contents/Resources，在 Windows 上位于 resources；
两处都试一下，找到哪个用哪个。
"""
import json
import os
import struct
import sys

# 体积大且与标题功能无关的依赖不解出。
SKIP = (
    'libreoffice', '/aws-sdk', '/@aws', '/@smithy', '/@anthropic-ai', '/openai/', '/@opentelemetry',
    'google-auth', 'fontkit', '/undici', 'dsh-web-frontend', 'dsh-otel', '/@babel', '/@swc', '/pi-ai', '/@earendil',
)

# 解出的文件是否属于运行时依赖；macOS 与 Windows 的 asar 内部布局可能不同，两处都认。
PREFIXES = ('/dsh/node_modules/', '/node_modules/')


def find_asar(app):
    """按 macOS 与 Windows 的目录布局找 app.asar。"""
    candidates = [
        os.path.join(app, 'Contents', 'Resources', 'app.asar'),  # macOS: xxx.app
        os.path.join(app, 'resources', 'app.asar'),             # Windows / Linux
    ]
    for path in candidates:
        if os.path.isfile(path):
            return path
    tried = '\n'.join(f'  {path}' for path in candidates)
    sys.exit(f'找不到 app.asar，试过：\n{tried}\n请确认参数指向 DeepSeek Harness 的安装目录（macOS 是 xxx.app 本身）。')


def walk(node, path=''):
    for name, value in node.get('files', {}).items():
        full = f'{path}/{name}'
        if 'files' in value:
            yield from walk(value, full)
        else:
            yield full, value


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    asar = find_asar(sys.argv[1])
    out = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'node_modules')
    with open(asar, 'rb') as f:
        f.read(12)
        header_len = struct.unpack('<I', f.read(4))[0]
        header = json.loads(f.read(header_len))
        base = (16 + header_len + 3) & ~3  # 头部按 4 字节对齐
        count = 0
        for path, meta in walk(header):
            if not path.startswith(PREFIXES) or meta.get('unpacked'):
                continue
            if any(s in path for s in SKIP) or path.endswith(('.map', '.md', '.d.ts')):
                continue
            f.seek(base + int(meta['offset']))
            data = f.read(meta['size'])
            relative = next(path[len(p):] for p in PREFIXES if path.startswith(p))
            target = os.path.join(out, relative)
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with open(target, 'wb') as w:
                w.write(data)
            count += 1
    print(f'已解出 {count} 个文件到 {out}')


if __name__ == '__main__':
    main()
