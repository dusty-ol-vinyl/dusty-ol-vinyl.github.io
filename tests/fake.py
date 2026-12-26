"""A fake Dropbox behind a local HTTPS proxy. The browser loads the real, unmodified site.

Every host the page contacts comes through here; anything unexpected is refused and recorded.
All library data is made up.
"""
import base64, hashlib, json, mimetypes, pathlib, re, socketserver, ssl, subprocess, threading, time
from urllib.parse import parse_qs, urlparse

ROOT = pathlib.Path(__file__).resolve().parent.parent
WORK = ROOT / 'tests' / '.work'
SITE = 'vinyl.test'
MEDIA = 'uc0fake.dl.dropboxusercontent.com'
CTYPE = {'mp3': 'audio/mpeg', 'm4a': 'audio/mp4', 'flac': 'audio/flac'}


def prepare():
    """Make a throwaway certificate and short test tones (done once)."""
    WORK.mkdir(exist_ok=True)
    if not (WORK / 'c.pem').exists():
        subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30', '-subj', '/CN=fake',
                        '-addext', f'subjectAltName=DNS:{SITE},DNS:*.dropboxapi.com,DNS:*.dl.dropboxusercontent.com',
                        '-keyout', WORK / 'k.pem', '-out', WORK / 'c.pem'], check=True, capture_output=True)
    for name, secs, args in [('a.mp3', 3, ['-b:a', '128k']), ('b.m4a', 3, ['-c:a', 'aac']), ('c.m4a', 3, ['-c:a', 'alac']),
                             ('d.flac', 3, []), ('long.mp3', 40, ['-b:a', '128k']), ('noise.m4a', 40, ['-af', 'aeval=random(0)*0.02,aformat=channel_layouts=mono', '-c:a', 'aac', '-b:a', '256k'])]:
        if not (WORK / name).exists():
            subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', f'sine=frequency=330:duration={secs}', '-af', 'volume=0.002', '-ar', '44100', *args, WORK / name], check=True)
    # Plain one-color pictures, alone and inside songs, so a test can tell which one was used.
    for color in ('red', 'blue', 'lime'):
        if not (WORK / f'{color}.jpg').exists():
            subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', f'color={color}:s=900x900:d=1', '-frames:v', '1', WORK / f'{color}.jpg'], check=True)
    for name, src, args in [('p23.mp3', 'a.mp3', ['-id3v2_version', '3']), ('p24.mp3', 'a.mp3', ['-id3v2_version', '4']), ('p.flac', 'd.flac', []),
                            ('p.m4a', 'b.m4a', []), ('plong.mp3', 'long.mp3', []), ('plong.m4a', 'noise.m4a', [])]:
        if not (WORK / name).exists():
            subprocess.run(['ffmpeg', '-v', 'error', '-i', WORK / src, '-i', WORK / 'lime.jpg', '-map', '0:a', '-map', '1:v', '-c', 'copy', *args, '-disposition:v', 'attached_pic',
                            '-metadata:s:v', 'comment=Cover (front)', '-metadata', 'title=' + 'x' * 300, WORK / name], check=True)
    sync = lambda n: bytes([n >> 21 & 127, n >> 14 & 127, n >> 7 & 127, n & 127])
    pic, back, song = (WORK / 'lime.jpg').read_bytes(), (WORK / 'red.jpg').read_bytes(), (WORK / 'a.mp3').read_bytes()
    # The oldest tag version, and one with the "unsynchronisation" escape and a back cover listed first.
    f = lambda kind, p: b'PIC' + (len(p) + 6).to_bytes(3, 'big') + b'\0JPG' + bytes([kind]) + b'\0' + p
    (WORK / 'p22.mp3').write_bytes(b'ID3\2\0\0' + sync(len(f(3, pic))) + f(3, pic) + song)
    f = lambda kind, p: b'APIC' + (len(p) + 14).to_bytes(4, 'big') + b'\0\0\0image/jpeg\0' + bytes([kind]) + b'\0' + p
    body = (f(4, back) + f(3, pic)).replace(b'\xff\0', b'\xff\0\0'); body = re.sub(rb'\xff(?=[\xe0-\xff])', b'\xff\0', body)
    (WORK / 'punsync.mp3').write_bytes(b'ID3\3\0\x80' + sync(len(body)) + body + song)


class Fake:
    def __init__(self, files, app_key='testkey', page=2000):
        self.app_key, self.page = app_key, page
        self.entries, self.audio = [], {}
        seen = set()
        for n, (path, src, *size) in enumerate(files):
            parts = path.split('/')
            for i in range(1, len(parts)):
                d = '/'.join(parts[:i])
                if d.lower() not in seen:
                    seen.add(d.lower())
                    self.entries.append({'.tag': 'folder', 'name': parts[i - 1], 'path_lower': '/' + d.lower(), 'path_display': '/' + d, 'id': f'id:d{len(seen)}'})
            # Dropbox can return the wrong letter case for parent folders in file paths.
            self.entries.append({'.tag': 'file', 'name': parts[-1], 'id': f'id:f{n}', 'path_lower': '/' + path.lower(),
                                 'path_display': '/' + '/'.join(p.lower() for p in parts[:-1]) + '/' + parts[-1],
                                 'size': size[0] if size else (WORK / src).stat().st_size if src else 9})
            self.audio[f'id:f{n}'] = src
        self.refused_hosts, self.calls, self.media, self.reads = [], [], [], []
        self.expire, self.missing, self.no_thumb, self.token_n, self.valid = set(), set(), set(), 0, None
        self.reset = False; self.down, self.scope, self.challenge = False, 'account_info.read files.content.read files.metadata.read', None
        fake = self

        class H(socketserver.BaseRequestHandler):
            def handle(self): fake._conn(self.request)

        class S(socketserver.ThreadingTCPServer):
            daemon_threads = True; allow_reuse_address = True; request_queue_size = 64
            def handle_error(self, *a): pass
        self.srv = S(('127.0.0.1', 0), H)
        self.port = self.srv.server_address[1]
        self.tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        self.tls.load_cert_chain(WORK / 'c.pem', WORK / 'k.pem')
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def _head(self, f):
        first = f.readline().decode('latin1').split()
        h = {}
        while (l := f.readline().decode('latin1').strip()):
            k, _, v = l.partition(':'); h[k.lower()] = v.strip()
        return first, h

    def _conn(self, sock):
        first, _ = self._head(sock.makefile('rb', 0))
        if not first: return
        host = first[1].split(':')[0]
        ok = host in (SITE, 'api.dropboxapi.com', 'content.dropboxapi.com', MEDIA)
        if not ok or first[0] != 'CONNECT':
            self.refused_hosts.append(host); sock.sendall(b'HTTP/1.1 403 No\r\nContent-Length: 0\r\n\r\n'); return
        if self.down and host != SITE: return
        sock.sendall(b'HTTP/1.1 200 OK\r\n\r\n')
        s = self.tls.wrap_socket(sock, server_side=True)
        f = s.makefile('rb')
        while True:
            first, h = self._head(f)
            if not first or (self.down and host != SITE): return s.close()
            body = f.read(int(h.get('content-length', 0)))
            code, head, data = self._route(host, first[0], first[1], h, body)
            head = {'Content-Length': len(data), **head}
            s.sendall((f'HTTP/1.1 {code} X\r\n' + ''.join(f'{k}: {v}\r\n' for k, v in head.items()) + '\r\n').encode() + (b'' if first[0] == 'HEAD' else data))

    def _route(self, host, method, url, h, body):
        path = urlparse(url).path
        if host == SITE:
            p = ROOT / 'docs' / (path.lstrip('/') or 'index.html')
            if not p.is_file(): return 404, {}, b''
            data = p.read_bytes()
            if path.endswith('config.js'): data = re.sub(rb"APP_KEY = '[^']*'", b"APP_KEY = '" + self.app_key.encode() + b"'", data)
            return 200, {'Content-Type': 'text/javascript' if p.suffix == '.js' else mimetypes.guess_type(p.name)[0] or 'application/json'}, data
        if host == MEDIA: return self._media(path, h)
        cors = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization,content-type,dropbox-api-arg,range', 'Content-Type': 'application/json'}
        if method == 'OPTIONS': return 200, cors, b''
        j = lambda o, c=200: (c, cors, json.dumps(o).encode())
        if path == '/oauth2/token':
            q = {k: v[0] for k, v in parse_qs(body.decode()).items()}
            assert 'client_secret' not in q
            if q['grant_type'] == 'authorization_code':
                want = base64.urlsafe_b64encode(hashlib.sha256(q['code_verifier'].encode()).digest()).rstrip(b'=').decode()
                if q['code'] != 'GOODCODE' or want != self.challenge: return j({'error': 'invalid_grant', 'error_description': "code doesn't exist or has expired"}, 400)
            self.token_n += 1; self.valid = f'tok{self.token_n}'
            self.calls.append((time.time(), 'token', q['grant_type']))
            return j({'access_token': self.valid, 'expires_in': 14400, 'refresh_token': 'refresh1', 'scope': self.scope})
        if h.get('authorization') != f'Bearer {self.valid}': return j({'error_summary': 'expired_access_token/'}, 401)
        if host == 'content.dropboxapi.com': return self._content(path, json.loads(h['dropbox-api-arg']), h, cors, j)
        arg = json.loads(body) if body else {}
        self.calls.append((time.time(), path, arg.get('path')))
        if path.startswith('/2/files/list_folder'):
            at = int(arg['cursor']) if 'cursor' in arg else 0
            if self.reset and 'cursor' in arg: self.reset = False; return j({'error_summary': 'reset/'}, 409)
            end = min(at + self.page, len(self.entries))
            return j({'entries': self.entries[at:end], 'cursor': str(end), 'has_more': end < len(self.entries)})
        if path == '/2/auth/token/revoke': return j({})
        if path == '/2/files/get_temporary_link':
            if arg['path'] in self.missing: return j({'error_summary': 'path/not_found/'}, 409)
            return j({'link': f'https://{MEDIA}/cd/0/get/{arg["path"][3:]}/{len(self.calls)}/file'})
        return j({'error_summary': 'unknown'}, 404)

    def _content(self, path, arg, h, cors, j):
        fid = arg.get('path') or arg['resource']['path']
        if fid in self.missing or not self.audio.get(fid): return j({'error_summary': 'path/not_found/'}, 409)
        data = (WORK / self.audio[fid]).read_bytes(); cors = {**cors, 'Content-Type': 'application/octet-stream'}
        if path.endswith('get_thumbnail_v2'):
            if fid in self.no_thumb: return j({'error_summary': 'unsupported_image/'}, 409)
            self.reads.append((fid, 'thumbnail', 0))
            return 200, cors, subprocess.run(['ffmpeg', '-v', 'error', '-i', WORK / self.audio[fid], '-vf', 'scale=640:640:force_original_aspect_ratio=decrease', '-f', 'mjpeg', '-'], check=True, capture_output=True).stdout
        m = re.match(r'bytes=(\d+)-(\d+)$', h.get('range', ''))
        if not m: self.reads.append((fid, 'whole', len(data))); return 200, cors, data
        a, b = int(m[1]), min(int(m[2]), len(data) - 1); self.reads.append((fid, 'part', b - a + 1))
        return 206, {**cors, 'Content-Range': f'bytes {a}-{b}/{len(data)}'}, data[a:b + 1]

    def _media(self, path, h):
        _, _, _, _, fid, serial, _ = path.split('/')
        self.media.append((time.time(), 'id:' + fid, serial))
        if ('id:' + fid) in self.expire or serial in self.expire:
            self.expire.discard('id:' + fid); self.expire.add(serial)  # this link stays dead; a fresh one works
            return 410, {}, b''
        src = self.audio['id:' + fid]
        data = (WORK / src).read_bytes() if src else b'not audio' * 500
        head = {'Content-Type': CTYPE.get((src or 'x.mp3').split('.')[-1]), 'Accept-Ranges': 'bytes'}
        m = re.match(r'bytes=(\d+)-(\d*)', h.get('range', ''))
        if not m: return 200, head, data
        a, b = int(m[1]), min(int(m[2] or len(data) - 1), len(data) - 1)
        if a >= len(data): return 416, {'Content-Range': f'bytes */{len(data)}'}, b''
        return 206, {**head, 'Content-Range': f'bytes {a}-{b}/{len(data)}'}, data[a:b + 1]
