"""Usage: run.py <webkit|chromium> <scenario>...   Exit code 1 if anything fails."""
import os, re, sys, time, traceback
from urllib.parse import parse_qs, urlparse
from playwright.sync_api import sync_playwright
from fake import Fake, prepare, SITE, WORK

URL = f'https://{SITE}/'
MIX = [('Ábel Ünnep/Café Été/01 Øresund.mp3', 'a.mp3'), ('Ábel Ünnep/Café Été/2. Naïve.m4a', 'b.m4a'),
       ('Ábel Ünnep/Café Été/03 - Señor X - Ça va.flac', 'd.flac'), ('Ábel Ünnep/Café Été/1-04 日本.m4a', 'c.m4a')]
# Chrome has no Apple Lossless decoder, so it gets AAC there. WebKit gets the real thing.
ALAC = 'c.m4a' if sys.argv[1:2] == ['webkit'] else 'b.m4a'
TEN = [(f'Band/Album/{n:02} Song {n}.{s.split(".")[1]}', s) for n, s in enumerate(['a.mp3', 'b.m4a', ALAC, 'd.flac'] * 3, 1)]


class T:
    def __init__(self, browser, files, **k):
        self.fake = Fake(files, **k)
        # A browser each: single-process mode allows only one session at a time.
        self.ctx = browser().new_context(ignore_https_errors=True, proxy={'server': f'http://127.0.0.1:{self.fake.port}'}, viewport={'width': 390, 'height': 844})
        self.errors = []; self.open()

    def open(self):
        self.page = self.ctx.new_page()
        self.page.on('console', lambda m: self.errors.append(m.text) if m.type == 'error' else None)
        self.page.on('pageerror', lambda e: self.errors.append(str(e)))
        self.page.goto(URL)

    def sign_in(self, code='GOODCODE'):
        p = self.page
        self.until("document.getElementById('auth-link').href.includes('challenge')")
        q = parse_qs(urlparse(p.get_attribute('#auth-link', 'href')).query)
        self.q = {k: v[0] for k, v in q.items()}; self.fake.challenge = self.q['code_challenge']
        p.fill('#code', code); p.click('#code-go')

    def ready(self):
        self.sign_in(); self.until("/track/.test(document.getElementById('list-msg').textContent)", timeout=20000)
        return self

    def until(self, js, timeout=15000):
        # Playwright's own wait_for_function needs eval, which the site's security policy forbids.
        end = time.time() + timeout / 1000
        while not self.page.evaluate(js):
            if time.time() > end: raise AssertionError(f'timed out: {js}\n{self.log()}')
            self.page.wait_for_timeout(100)

    def log(self): return self.page.input_value('#log')
    def text(self, s): return self.page.inner_text(s)
    def wait_log(self, s, n=1, secs=30):
        end = time.time() + secs
        while self.log().count(s) < n:
            if time.time() > end: raise AssertionError(f'timed out waiting for {n}x "{s}"')
            self.page.wait_for_timeout(100)


def signin(b):
    t = T(b, MIX); t.sign_in('WRONG')
    t.until("document.getElementById('signin-msg').textContent.includes('expired')")
    t.page.reload(); t.ready()  # the verifier survives a reload while the Dropbox page is open
    assert t.q['token_access_type'] == 'offline' and t.q['code_challenge_method'] == 'S256' and 'redirect_uri' not in t.q
    assert '.write' not in t.q['scope']
    t.page.reload(); t.until("/track/.test(document.getElementById('list-msg').textContent)")
    w = T(b, MIX); w.fake.scope += ' files.content.write'; w.sign_in()
    w.until("document.getElementById('signin-msg').textContent.includes('write permission')")
    assert w.page.evaluate("localStorage.getItem('vinyl.auth')") is None
    assert not t.errors or all('400' in e for e in t.errors), t.errors


def names(b):
    t = T(b, MIX + [('X/Y/<img src=x onerror=alert(1)>.mp3', 'a.mp3'), ('X/Y/05 Locked.m4p', 'a.mp3'), ('X/Y/cover.jpg', 'a.mp3')]).ready()
    s = t.text('#list')
    for w in ('Øresund', 'Naïve', 'Ça va', 'Señor X', '日本', 'Ábel Ünnep', 'Café Été', '<img src=x', 'Protected'): assert w in s, w
    assert 'ábel' not in s and 'cover' not in s and t.page.locator('#list img').count() == 0
    order = [x.split('\n')[0] for x in t.page.locator('#list button').all_inner_texts()]
    assert order[:4] == ['Øresund', 'Naïve', 'Ça va', '日本'], order
    got = t.page.evaluate("""async()=>{const {parseName:p}=await import('/js/names.js');
      return ['1. Title.mp3','12. A. B.mp3','02 Title.mp3','1-05 Title.m4a','04 - Artist - Title.flac','04 - Title.mp3','79166.mp3','08.mp3','Track  4.mp3','No Number.mp3']
      .map(f=>{const r=p(f);return [r.disc,r.track,r.artist??null,r.title]})}""")
    assert got == [[None, 1, None, 'Title'], [None, 12, None, 'A. B'], [None, 2, None, 'Title'], [1, 5, None, 'Title'], [None, 4, 'Artist', 'Title'],
                   [None, 4, None, 'Title'], [None, None, None, '79166'], [None, None, None, '08'], [None, None, None, 'Track  4'], [None, None, None, 'No Number']], got
    assert not t.errors, t.errors


def _ten(b, method):
    t = T(b, TEN).ready(); t.page.check(f'input[value={method}]')
    t.page.locator('#list button').first.click()
    t.wait_log('end of list', secs=75); g = t.log()
    assert '12 in a row' in g, g
    assert 'NOT READY' not in g and 'media error' not in g and 'SKIPPED' not in g, g
    assert ('ended event' in g) == (method == 'plain'), g
    print('   gaps ms:', re.findall(r'gap (\d+) ms', g))
    links = [a for _, p, a in t.fake.calls if p.endswith('temporary_link')]
    assert sorted(links) == sorted(f'id:f{n}' for n in range(12)), links  # exactly one link per track
    first = {}
    for at, i, _ in t.fake.media: first.setdefault(i, at)
    for at, p, a in t.fake.calls:
        if p.endswith('temporary_link') and a != 'id:f0': assert first[a] - at > 1, 'link was not fetched early'
    assert not re.search(r'Song|Band|tok\d|refresh1|https://\w+\.dl', g), 'private text in log'
    assert set(t.fake.refused_hosts) <= set(), t.fake.refused_hosts
    assert not t.errors, t.errors
def ten_loop(b): _ten(b, 'loop')
def ten_plain(b): _ten(b, 'plain')


def expired(b):
    t = T(b, TEN[:4]).ready(); t.fake.expire.add('id:f1'); t.page.locator('#list button').first.click()
    t.wait_log('end of list'); g = t.log(); assert '4 in a row' in g and '(retry)' in g and 'SKIPPED' not in g, g
    # The access token dies as well
    t.fake.valid = 'revoked'; t.page.click('#refresh'); t.wait_log('access token refreshed'); t.wait_log('listed 4 tracks', 2)


def old_link(b):
    t = T(b, [('A/B/01 Long.mp3', 'long.mp3'), TEN[0]]).ready(); t.page.locator('#list button').nth(0).click(); t.wait_log('link ready #2')
    first = len([c for c in t.fake.calls if c[1].endswith('link')])
    t.page.evaluate("() => { const n = Date.now; Date.now = () => n() + 5 * 3600e3 }")  # five hours later
    t.wait_log('link ready #2', 2)
    assert len([c for c in t.fake.calls if c[1].endswith('link')]) > first


def bad(b):
    f = [TEN[0], ('Band/Album/02 Broken.mp3', None), ('Band/Album/03 Gone.mp3', 'a.mp3'), TEN[3]]
    t = T(b, f).ready(); t.fake.missing.add('id:f2'); t.page.locator('#list button').first.click(); t.wait_log('end of list')
    n = t.text('#notices'); assert 'Skipped “Broken”' in n and 'Skipped “Gone”' in n, n
    assert '2 in a row' in t.log(), t.log()
    t = T(b, [(f'B/A/{n:02} Bad.mp3', None) for n in range(1, 9)]).ready(); t.page.locator('#list button').first.click()
    t.until("document.getElementById('notices').textContent.includes('five tracks in a row')", timeout=30000)


def offline(b):
    t = T(b, TEN[:4]).ready(); t.page.locator('#list button').first.click(); t.wait_log('link ready #2')
    t.fake.down = True
    t.until("document.getElementById('notices').textContent.includes('Connection lost')", timeout=45000)
    assert 'SKIPPED' not in t.log(), t.log()
    t.fake.down = False; t.page.evaluate("dispatchEvent(new Event('online'))")
    t.wait_log('end of list'); assert 'SKIPPED' not in t.log(), t.log()


def stops(b):
    t = T(b, [('A/B/01 Long.mp3', 'long.mp3'), TEN[0]]).ready(); t.page.locator('#list button').first.click(); t.wait_log('playing #1')
    t.page.wait_for_timeout(6500); t.page.close(); t.open(); t.page.wait_for_selector('#stopped:not([hidden])')
    s = t.text('#stopped-text'); assert '“Long”' in s and 'closed' in s and re.search(r'at 0:0[4-7]', s), s
    t.page.reload(); t.page.wait_for_timeout(800); assert t.page.is_hidden('#stopped'), 'explained twice'
    t.page.wait_for_selector('#list button'); t.page.locator('#list button').first.click(); t.wait_log('playing #1', 2)  # plays again after reopening
    n = t.log().count('PAUSED BY'); t.page.evaluate("document.getElementById('audio').pause()"); t.wait_log('PAUSED BY SOMETHING ELSE', n + 1)
    t.page.click('#play'); t.wait_log('playing #1', 3); assert t.text('#play') == 'Pause'
    t.page.evaluate("document.getElementById('audio').pause()"); t.wait_log('PAUSED BY SOMETHING ELSE', n + 2)
    t.page.close(); t.open(); t.page.wait_for_selector('#stopped:not([hidden])'); assert 'Siri' in t.text('#stopped-text')
    t.page.reload(); t.page.wait_for_selector('#list button'); t.page.locator('#list button').first.click(); t.until("document.getElementById('play').textContent==='Pause' && document.getElementById('audio').currentTime>0.3")
    t.page.click('#play'); t.wait_log('paused by you'); t.page.close(); t.open(); t.page.wait_for_timeout(800); assert t.page.is_hidden('#stopped'), 'a normal pause was reported as a stop'


def back(b):
    # Something takes the sound while the app is hidden; the reason is shown on return, once.
    t = T(b, [('A/B/01 Long.mp3', 'long.mp3'), TEN[0]]).ready(); p = t.page; p.locator('#list button').first.click(); t.wait_log('playing #1')
    hide = "h => { Object.defineProperty(document, 'hidden', { value: h, configurable: true }); document.dispatchEvent(new Event('visibilitychange')) }"
    p.evaluate(hide, True); p.wait_for_timeout(300); p.evaluate(hide, False); p.wait_for_timeout(200)
    assert p.is_hidden('#stopped'), 'a stop was reported while music was playing'
    p.evaluate(hide, True); p.evaluate("document.getElementById('audio').pause()"); t.wait_log('PAUSED BY'); p.evaluate(hide, False)
    p.wait_for_selector('#stopped:not([hidden])'); assert 'Siri' in t.text('#stopped-text')
    p.click('#stopped-ok'); p.evaluate(hide, True); p.wait_for_timeout(50); p.evaluate(hide, False); p.wait_for_timeout(200); assert p.is_hidden('#stopped'), 'explained twice'


def controls(b):
    t = T(b, [('A/B/01 Long.mp3', 'long.mp3'), *TEN[:3]]).ready(); p = t.page
    p.evaluate("""() => { window.h = {}; navigator.mediaSession.probe = 1;
      const s = MediaSession.prototype.setActionHandler; MediaSession.prototype.setActionHandler = function (k, f) { h[k] = f; return s.call(this, k, f) } }""")
    # Hook the prototype, not navigator.mediaSession: WebKit may discard and recreate that object's
    # JavaScript side at any time, dropping anything a script attached to it. The probe shows if it did.
    p.locator('#list button').first.click(); t.wait_log('playing #1')
    print('    mediaSession object kept its probe:', p.evaluate("navigator.mediaSession.probe === 1"))
    hooked, title = p.evaluate("[Object.keys(h).sort().join(), navigator.mediaSession.metadata?.title ?? null]")
    assert title == 'Long', f'APP: lock-screen title is {title!r}'
    assert hooked == 'nexttrack,pause,play,previoustrack,seekbackward,seekforward,seekto', f'handlers seen: {hooked!r}'
    assert p.evaluate("h.seekbackward === null && h.seekforward === null"), 'APP: the 10-second skip buttons were not turned off'
    p.evaluate("h.pause({})"); t.wait_log('paused by you'); assert p.evaluate("document.getElementById('audio').paused")
    p.evaluate("h.play({})"); t.wait_log('playing #1', 2)
    p.evaluate("h.seekto({seekTime:38.5})"); t.wait_log('1 in a row'); t.wait_log('playing #2')
    p.evaluate("h.seekto({seekTime:0})"); p.wait_for_timeout(400); assert '2 in a row' not in t.log(), 'a seek to 0 was mistaken for the end'
    p.evaluate("h.nexttrack({})"); t.wait_log('playing #3'); p.evaluate("h.previoustrack({})"); t.wait_log('playing #2', 2)


# What the lock screen is given: the song's title and the color at the middle of its picture.
LOCK = '''async () => { const m = navigator.mediaSession.metadata, src = m?.artwork?.[0]?.src; if (!src) return [m?.title ?? null, null];
  const i = new Image(); i.src = src; await i.decode(); const c = document.createElement('canvas'); c.width = c.height = 1; const x = c.getContext('2d');
  x.drawImage(i, i.width / 2 - 1, i.height / 2 - 1, 2, 2, 0, 0, 1, 1); const [r, g, b] = x.getImageData(0, 0, 1, 1).data;
  return [m.title, r > 200 && g < 60 ? 'red' : g > 200 && r < 60 ? 'lime' : b > 200 && r < 60 ? 'blue' : 'drawn', src.slice(0, 11), Math.max(i.width, i.height), document.getElementById('cover').src === src] }'''
def art(b):
    lib = [('A/Both/01 Both.mp3', 'p23.mp3', 'red', 'folder'), ('A/Large/01 Large.mp3', 'a.mp3', 'blue', 'folder'), ('A/Set/CD 2/01 Disc.mp3', 'a.mp3', 'red', 'folder'), ('A/Fallback/01 Fallback.mp3', 'a.mp3', 'red', 'folder'),
           ('B/V22/01 V22.mp3', 'p22.mp3', 'lime', 'inside'), ('B/V23/01 V23.mp3', 'p23.mp3', 'lime', 'inside'), ('B/V24/01 V24.mp3', 'p24.mp3', 'lime', 'inside'), ('B/Escaped/01 Escaped.mp3', 'punsync.mp3', 'lime', 'inside'),
           ('B/Flac/01 Flac.flac', 'p.flac', 'lime', 'inside'), ('B/Four/01 Four.m4a', 'plong.m4a', 'lime', 'inside'), ('B/Long/01 Longer.mp3', 'plong.mp3', 'lime', 'inside'),
           ('C/Naïve <b>Café</b> & a Very Long Album Name That Goes On/01 None.mp3', 'a.mp3', 'drawn', 'made'), ('C/Broken/01 Tone.mp3', 'a.mp3', 'drawn', 'made'),
           ('Compilations/Mix/01 First.mp3', 'p23.mp3', 'lime', 'inside'), ('Compilations/Mix/02 Second.mp3', 'a.mp3', 'drawn', 'made')]
    pics = [('A/Both/large_cover.jpg', 'blue.jpg'), ('A/Both/Cover.jpg', 'lime.jpg'), ('A/Both/Folder.JPG', 'red.jpg'), ('A/Large/large_cover.jpg', 'blue.jpg'), ('A/Set/folder.jpg', 'red.jpg'),
            ('A/Fallback/folder.jpg', 'red.jpg'), ('C/Broken/folder.jpg', None), ('C/Broken/back.jpg', 'red.jpg'), ('A/folder.jpg', 'blue.jpg')]
    t = T(b, [x[:2] for x in lib] + pics); t.fake.no_thumb.add(f'id:f{len(lib) + 5}'); t.ready(); p = t.page
    ids = {}
    for n, (path, _, color, kind) in enumerate(lib):
        title = path.split(' ', 1)[1].split('/')[-1].rsplit('.', 1)[0].split(' ')[-1]; ids[title] = f'id:f{n}'
        p.locator('#list button', has_text=title).first.click()
        end = time.time() + 12
        while (got := p.evaluate(LOCK))[0] != title or not got[1]:
            assert time.time() < end, f'{title}: no cover, {got}\n{t.log()[-1500:]}'
            p.wait_for_timeout(50)
        assert got[1] == color and got[2] == 'data:image/' and got[3] <= 640 and got[4], f'{title}: expected {color}, got {got}'
        assert re.findall(r'cover #\d+ \w+: (\w+)', t.log())[-1] == kind, f'{title}: {t.log()[-600:]}'
    for title in ('Four', 'Longer'):  # only small pieces of a song are read, never the song
        n = sum(r[2] for r in t.fake.reads if r[0] == ids[title]); size = (WORK / dict((x[0].split(' ')[-1].split('.')[0], x[1]) for x in lib)[title]).stat().st_size
        print(f'    read {n} of {size} bytes to find the picture in {title}'); assert 0 < n < size / 2
    assert not [r for r in t.fake.reads if r[1] == 'whole' and r[0] != f'id:f{len(lib) + 5}'], t.fake.reads
    assert not re.search(r'Both|Large|Naïve|Café|Compilations|id:f|https://\w+\.dropbox', t.log()), 'private text in log'
    assert not t.fake.refused_hosts and all('409' in e for e in t.errors), (t.fake.refused_hosts, t.errors)
    # The connection drops while a cover is being looked up: a made one is shown, and the real one next time.
    t = T(b, [('A/B/01 One.mp3', 'plong.mp3'), ('A/B/folder.jpg', 'red.jpg')]).ready(); p = t.page
    p.evaluate("() => { const f = window.fetch; window.fetch = (u, o) => String(u).includes('content.') ? Promise.reject(new TypeError('x')) : f(u, o); window.back = () => { window.fetch = f } }")
    p.locator('#list button').first.click(); t.wait_log('cover #1 mp3: made'); assert p.evaluate(LOCK)[1] == 'drawn'
    p.evaluate('back()'); p.locator('#list button').first.click(); t.wait_log('cover #1 mp3: folder'); assert p.evaluate(LOCK)[1] == 'red'


def locked_art(b):
    # Covers for the next songs are found while the phone is locked, with nothing drawn on a canvas.
    t = T(b, [('A/One/01 One.mp3', 'a.mp3'), ('A/Two/01 Two.mp3', 'p23.mp3'), ('A/Three/01 Three.mp3', 'a.mp3'), ('A/Four/01 Four.flac', 'p.flac'), ('A/One/folder.jpg', 'red.jpg')]).ready(); p = t.page
    p.get_by_text('One', exact=False).nth(0); p.locator('#list button', has_text='Four').first.wait_for()
    p.locator('#list button').first.click(); t.wait_log('playing #1'); p.wait_for_timeout(700)
    p.evaluate("() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); HTMLCanvasElement.prototype.getContext = () => { throw new Error('locked') }; window.seen = {}; }")
    end = time.time() + 40; seen = {}
    while 'end of list' not in t.log():
        m = p.evaluate("[navigator.mediaSession.metadata?.title, navigator.mediaSession.metadata?.artwork?.length || 0]"); seen[m[0]] = m[1]
        assert time.time() < end, t.log(); p.wait_for_timeout(100)
    assert len(seen) == 4 and all(seen.values()), (seen, t.log()); assert 'drawing failed' not in t.log() and 'cover: inside failed' not in t.log(), t.log()
    assert t.log().count(', ready') >= 3, 'covers were not ready before their songs\n' + t.log()


def big(b):
    files = [(f'Artist {n // 160:03}/Älbum {n // 16:04}/{n % 16 + 1:02} Sóng {n}.mp3', 'a.mp3', 5_000_000 + n) for n in range(16000)]
    t = T(b, files).ready(); m = re.search(r'listed (\d+) tracks in (\d+) ms', t.log()); print('   ', m[0])
    assert m[1] == '16000' and int(m[2]) < 8000 and t.page.locator('#list button').count() == 300
    t.page.click('#mix'); t.wait_log('playing #1')


if __name__ == '__main__':
    prepare(); failed = 0
    with sync_playwright() as pw:
        b = lambda: pw.webkit.launch() if sys.argv[1] == 'webkit' else pw.chromium.launch(args=['--mute-audio', '--autoplay-policy=user-gesture-required'] + (['--no-sandbox', '--single-process'] if os.environ.get('ONE_PROCESS') else []))
        for n in sys.argv[2:]:
            t0 = time.time()
            try: globals()[n](b); print(f'ok   {sys.argv[1]} {n} {time.time() - t0:.0f}s')
            except Exception: failed = 1; e = sys.exc_info()[1]; print(f'FAIL {sys.argv[1]} {n} lines {[f.lineno for f in traceback.extract_tb(e.__traceback__) if "run.py" in f.filename]}: {str(e)[:2500]}')
    sys.exit(failed)
