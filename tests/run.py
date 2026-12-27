"""Usage: run.py <webkit|chromium> <scenario>...   Exit code 1 if anything fails."""
import json, os, re, sys, time, traceback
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
        # The test certificate is not trusted, and a browser may refuse to keep the app's offline copy because of it.
        self.page.on('console', lambda m: self.errors.append(m.text) if m.type == 'error' and 'certificate' not in m.text else None)
        self.page.on('pageerror', lambda e: self.errors.append(str(e)))
        self.page.goto(URL)

    def sign_in(self, code='GOODCODE'):
        p = self.page
        self.until("document.getElementById('auth-link').href.includes('challenge')")
        q = parse_qs(urlparse(p.get_attribute('#auth-link', 'href')).query)
        self.q = {k: v[0] for k, v in q.items()}; self.fake.challenge = self.q['code_challenge']
        p.fill('#code', code); p.click('#code-go')

    def ready(self):
        self.sign_in(); self.until("document.querySelector('.albums .al') && /Last checked/.test(document.getElementById('list-msg').textContent)", timeout=20000)
        return self

    def play(self, n=0, album=0):
        """Plays a song the way a listener would: Albums, an album, a song."""
        p = self.page; p.evaluate("document.querySelectorAll('.sheet').forEach(s => s.remove())")
        if p.is_visible('#np'): p.click('#np .hide')
        p.click('[data-t=albums]'); p.locator('.albums .al').nth(album).click(); p.locator('.album .tr').nth(n).click()

    def press(self, id): self.page.evaluate("i => document.getElementById(i).click()", id)  # buttons on the hidden page

    def until(self, js, timeout=15000):
        # Playwright's own wait_for_function needs eval, which the site's security policy forbids.
        end = time.time() + timeout / 1000
        while not self.page.evaluate(js):
            if time.time() > end: raise AssertionError(f'timed out: {js}\n{self.log()}')
            self.page.wait_for_timeout(100)

    def log(self): return self.page.evaluate("import('/js/log.js').then((m) => m.logText())")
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
    t.page.reload(); t.until("document.querySelector('.albums .al')")
    w = T(b, MIX); w.fake.scope += ' files.content.write'; w.sign_in()
    w.until("document.getElementById('signin-msg').textContent.includes('write permission')")
    assert w.page.evaluate("localStorage.getItem('vinyl.auth')") is None
    assert not t.errors or all('400' in e for e in t.errors), t.errors


def names(b):
    t = T(b, MIX + [('X/Y/<img src=x onerror=alert(1)>.mp3', 'a.mp3'), ('X/Y/05 Locked.m4p', 'a.mp3'), ('X/Set/CD 2/01 Second.mp3', 'a.mp3'), ('X/Set/CD 1/01 First.mp3', 'a.mp3'),
                    ('The Zed/Q/1.mp3', 'a.mp3'), ('X/loose.mp3', 'a.mp3'), ('root.mp3', 'a.mp3')]).ready(); p = t.page
    caps = p.locator('.albums .al .cap').all_inner_texts(); assert caps == ['Café Été\nÁbel Ünnep', 'Other songs\nUnknown Artist', 'Other songs\nX', 'Set\nX', 'Y\nX', 'Q\nThe Zed'], caps
    p.locator('.albums .al').first.click(); assert p.locator('.album .tt b').all_inner_texts() == ['Øresund', 'Naïve', 'Ça va', '日本']; assert 'Señor X' in t.text('.album')
    p.click('#back'); p.locator('.al', has_text='Set').click(); assert p.locator('.album .part').all_inner_texts() == ['Disc 1', 'Disc 2'] and p.locator('.album .tt b').all_inner_texts() == ['First', 'Second']
    p.click('#back'); p.locator('.al', has_text='Y').last.click(); s = t.text('.album'); assert '<img src=x' in s and 'Copy-protected' in s and p.locator('.album .tr:disabled').count() == 1 and p.locator('.album .tt img').count() == 0
    p.click('[data-t=artists]'); assert p.locator('.ar b').all_inner_texts() == ['Ábel Ünnep', 'Unknown Artist', 'X', 'The Zed']
    got = p.evaluate("""async()=>{const {parseName:p}=await import('/js/names.js');
      return ['1. Title.mp3','12. A. B.mp3','02 Title.mp3','1-05 Title.m4a','04 - Artist - Title.flac','04 - Title.mp3','79166.mp3','08.mp3','Track  4.mp3','No Number.mp3']
      .map(f=>{const r=p(f);return [r.disc,r.track,r.artist??null,r.title]})}""")
    assert got == [[None, 1, None, 'Title'], [None, 12, None, 'A. B'], [None, 2, None, 'Title'], [1, 5, None, 'Title'], [None, 4, 'Artist', 'Title'],
                   [None, 4, None, 'Title'], [None, None, None, '79166'], [None, None, None, '08'], [None, None, None, 'Track  4'], [None, None, None, 'No Number']], got
    assert not t.errors, t.errors


def browse(b):
    f = [(f'Band {c}/{al}/{n:02} {c}{al}{n}.mp3', 'a.mp3') for c in 'ABC' for al in ('One', 'Two') for n in range(1, 5)] + [('Björk Ñandú/Été/01 Señor Moon.mp3', 'long.mp3')]
    t = T(b, f).ready(); p = t.page; order = lambda: p.evaluate("[...document.querySelectorAll('.sheet .tt b')].map(e => e.textContent)")
    # Search: accents and capitals don't matter, and words may be split across song, album and artist.
    p.click('[data-t=search]'); p.fill('#q', 'bjork senor'); p.locator('.search .more').first.wait_for(); assert t.text('.search .line:has(.more) .tt b') == 'Señor Moon'
    p.fill('#q', 'zzzz'); t.until("document.querySelector('.search').textContent.includes('No matches')"); p.fill('#q', ''); t.until("document.querySelector('.search').textContent.includes('Type part')")
    p.fill('#q', 'senor'); p.locator('.search .line:has(.more) .tr').first.click(); t.wait_log('playing #1'); assert t.text('#mini .cap b') == 'Señor Moon'
    # The queue: play next, add to the end, remove, jump
    p.click('[data-t=artists]'); p.locator('.ar').nth(0).click(); assert '2 albums, 8 songs' in t.text('.artist')
    for song, act in (('AOne2', 'Add to the end'), ('AOne3', 'Play next'), ('AOne4', 'Play next')): p.locator('.artist .line', has_text=song).locator('.more').click(); p.locator('.sheet .act', has_text=act).click()
    p.click('#mini .open'); p.click('#np .up'); assert order() == ['AOne4', 'AOne3', 'AOne2'], order()
    p.locator('.sheet .more').nth(1).click(); assert order() == ['AOne4', 'AOne2']; p.locator('.sheet .tr').nth(1).click(); t.until("document.querySelector('#np h1').textContent === 'AOne2'")
    # Links lead to the album and the artist; Back returns to where the list was
    p.click('#np .from'); assert t.text('.album:not([hidden]) h1') == 'One'; p.click('#back'); assert t.text('.artist:not([hidden]) h1') == 'Band A'; p.click('#back'); assert p.is_visible('.artists')
    # Shuffle keeps the song that is playing, changes only the order, and can be undone
    p.locator('.ar').nth(1).click(); p.locator('.artist .tr').nth(2).click(); t.until("document.querySelector('#mini .cap b').textContent === 'BOne3'"); p.click('#mini .open'); n = t.log().count('start #')
    p.click('#np .mix'); assert p.get_attribute('#np .mix', 'aria-pressed') == 'true' and t.text('#np h1') == 'BOne3'; p.click('#np .up'); s = order(); assert len(s) == 7 and 'BOne3' not in s and len(set(s)) == 7; p.click('.shut')
    p.click('#np .mix'); p.click('#np .up'); assert order() == ['BOne4', 'BTwo1', 'BTwo2', 'BTwo3', 'BTwo4'], order(); p.click('.shut'); assert t.log().count('start #') == n, 'shuffling interrupted the song'
    p.click('#np .hide'); p.click('[data-t=albums]'); p.click('.all'); t.until("document.querySelector('#np').hidden && document.querySelector('#mini')"); p.click('#mini .open'); p.click('#np .up'); assert '24' not in order() and len(order()) == 24
    # Opening again shows the list from this device at once, even without a connection, and notes later changes.
    p.close(); t.fake.down = True; t.open(); t.until("document.querySelectorAll('.albums .al').length === 7", 4000); p = t.page; t.wait_log('listing failed', secs=40)
    calls = len(t.fake.calls); t.fake.down = False; e = t.fake.entries; e.append({'.tag': 'deleted', 'name': 'Band A', 'path_lower': '/band a', 'path_display': '/Band A'})
    e += [{'.tag': 'folder', 'name': 'New', 'path_lower': '/new', 'path_display': '/New', 'id': 'id:dn'}, {'.tag': 'folder', 'name': 'Fresh', 'path_lower': '/new/fresh', 'path_display': '/New/Fresh', 'id': 'id:dm'}, {'.tag': 'file', 'name': '1. Hi.mp3', 'path_lower': '/new/fresh/1. hi.mp3', 'path_display': '/New/Fresh/1. Hi.mp3', 'id': 'id:f0', 'size': 9}]
    # Coming back to the app checks again after a failed check, without being asked.
    p.evaluate("document.dispatchEvent(new Event('visibilitychange'))"); t.until("document.querySelector('.albums').textContent.includes('Fresh')"); assert 'Band A' not in t.text('.albums'); assert [c[1] for c in t.fake.calls[calls:]] == ['/2/files/list_folder/continue'], t.fake.calls[calls:]
    t.fake.reset = True; t.press('refresh'); t.wait_log('starting the list again'); t.until("!document.getElementById('refresh').disabled"); assert 'Fresh' in t.text('.albums')
    # The diagnostics page opens only by pressing and holding the heading
    assert p.is_hidden('#diag'); p.hover('.albums h1'); p.mouse.down(); p.wait_for_timeout(1100); p.mouse.up(); assert p.is_visible('#diag') and 'Copy log' in t.text('#diag'); p.click('#diag-close'); assert p.is_hidden('#diag')
    p.on('dialog', lambda d: d.accept()); t.press('signout'); t.until("!document.getElementById('signin').hidden"); assert p.evaluate("import('/js/store.js').then(m => m.load('list', 'dropbox'))") is None, 'the list survived signing out'
    assert t.text('#q') == '' and all('ERR_' in x or 'Failed' in x or 'cannot load https://api.dropboxapi.com' in x or x == 'The network connection was lost.' for x in t.errors), t.errors


def _ten(b, method):
    t = T(b, TEN).ready(); t.page.evaluate("m => document.querySelector(`input[value=${m}]`).click()", method); t.play()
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
    t = T(b, TEN[:4]).ready(); t.fake.expire.add('id:f1'); t.play()
    t.wait_log('end of list'); g = t.log(); assert '4 in a row' in g and '(retry)' in g and 'SKIPPED' not in g, g
    # The access token dies as well
    t.fake.valid = 'revoked'; t.press('refresh'); t.wait_log('access token refreshed'); t.wait_log('listed no changes')


def old_link(b):
    t = T(b, [('Band/Album/00 Long.mp3', 'long.mp3'), TEN[0]]).ready(); t.play(); t.wait_log('link ready #2')
    first = len([c for c in t.fake.calls if c[1].endswith('link')])
    t.page.evaluate("() => { const n = Date.now; Date.now = () => n() + 5 * 3600e3 }")  # five hours later
    t.wait_log('link ready #2', 2)
    assert len([c for c in t.fake.calls if c[1].endswith('link')]) > first


def bad(b):
    f = [TEN[0], ('Band/Album/02 Broken.mp3', None), ('Band/Album/03 Gone.mp3', 'a.mp3'), TEN[3]]
    t = T(b, f).ready(); t.fake.missing.add('id:f2'); t.play(); t.wait_log('end of list')
    n = t.text('#notices'); assert 'Skipped “Broken”' in n and 'Skipped “Gone”' in n, n
    assert '2 in a row' in t.log(), t.log()
    t = T(b, [(f'B/A/{n:02} Bad.mp3', None) for n in range(1, 9)]).ready(); t.play()
    t.until("document.getElementById('notices').textContent.includes('five tracks in a row')", timeout=30000)


def offline(b):
    t = T(b, TEN[:4]).ready(); t.play(); t.wait_log('link ready #2')
    t.fake.down = True
    t.until("document.getElementById('notices').textContent.includes('Connection lost')", timeout=45000)
    assert 'SKIPPED' not in t.log(), t.log()
    t.fake.down = False; t.page.evaluate("dispatchEvent(new Event('online'))")
    t.wait_log('end of list'); assert 'SKIPPED' not in t.log(), t.log()


def stops(b):
    t = T(b, [('Band/Album/00 Long.mp3', 'long.mp3'), TEN[0]]).ready(); t.play(); t.wait_log('playing #1')
    t.page.wait_for_timeout(6500); t.page.close(); t.open(); t.page.wait_for_selector('#stopped')
    s = t.text('#stopped'); assert '“Long”' in s and 'closed' in s and re.search(r'at 0:0[4-7]', s), s
    t.page.reload(); t.page.wait_for_timeout(800); assert t.page.is_hidden('#stopped'), 'explained twice'
    t.page.wait_for_selector('.albums .al'); t.play(); t.wait_log('playing #1', 2)  # plays again after reopening
    n = t.log().count('PAUSED BY'); t.page.evaluate("document.getElementById('audio').pause()"); t.wait_log('PAUSED BY SOMETHING ELSE', n + 1)
    t.page.click('#mini .pp'); t.wait_log('playing #1', 3); assert t.page.get_attribute('#mini .pp', 'aria-label') == 'Pause'
    t.page.evaluate("document.getElementById('audio').pause()"); t.wait_log('PAUSED BY SOMETHING ELSE', n + 2)
    t.page.close(); t.open(); t.page.wait_for_selector('#stopped'); assert 'Siri' in t.text('#stopped')
    t.page.reload(); t.page.wait_for_selector('.albums .al'); t.play(); t.until("document.querySelector('#mini .pp').ariaLabel==='Pause' && document.getElementById('audio').currentTime>0.3")
    t.page.click('#mini .pp'); t.wait_log('paused by you'); t.page.close(); t.open(); t.page.wait_for_timeout(800); assert t.page.is_hidden('#stopped'), 'a normal pause was reported as a stop'


def back(b):
    # Something takes the sound while the app is hidden; the reason is shown on return, once.
    t = T(b, [('Band/Album/00 Long.mp3', 'long.mp3'), TEN[0]]).ready(); p = t.page; t.play(); t.wait_log('playing #1')
    hide = "h => { Object.defineProperty(document, 'hidden', { value: h, configurable: true }); document.dispatchEvent(new Event('visibilitychange')) }"
    p.evaluate(hide, True); p.wait_for_timeout(300); p.evaluate(hide, False); p.wait_for_timeout(200)
    assert p.is_hidden('#stopped'), 'a stop was reported while music was playing'
    p.evaluate(hide, True); p.evaluate("document.getElementById('audio').pause()"); t.wait_log('PAUSED BY'); p.evaluate(hide, False)
    p.wait_for_selector('#stopped'); assert 'Siri' in t.text('#stopped')
    p.click('#stopped button'); p.evaluate(hide, True); p.wait_for_timeout(50); p.evaluate(hide, False); p.wait_for_timeout(200); assert p.is_hidden('#stopped'), 'explained twice'


def controls(b):
    t = T(b, [('Band/Album/00 Long.mp3', 'long.mp3'), *TEN[:3]]).ready(); p = t.page
    p.evaluate("""() => { window.h = {}; navigator.mediaSession.probe = 1;
      const s = MediaSession.prototype.setActionHandler; MediaSession.prototype.setActionHandler = function (k, f) { h[k] = f; return s.call(this, k, f) } }""")
    # Hook the prototype, not navigator.mediaSession: WebKit may discard and recreate that object's
    # JavaScript side at any time, dropping anything a script attached to it. The probe shows if it did.
    t.play(); t.wait_log('playing #1')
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
  return [m.title, r > 200 && g < 60 ? 'red' : g > 200 && r < 60 ? 'lime' : b > 200 && r < 60 ? 'blue' : 'drawn', src.slice(0, 11), Math.max(i.width, i.height), [...document.querySelectorAll('#mini .cov img')].some((e) => e.src === src)] }'''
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
        p.click('[data-t=search]') if p.is_hidden('.search') else None; p.fill('#q', title); p.locator('.search .line:has(.more) .tr', has=p.get_by_text(title, exact=True)).first.click()
        end = time.time() + 12
        while (got := p.evaluate(LOCK))[0] != title or not got[1]:
            assert time.time() < end, f'{title}: no cover, {got}\n{t.log()[-1500:]}'
            p.wait_for_timeout(50)
        assert got[1] == color and got[2] == 'data:image/' and got[3] <= 640 and (got[4] or color == 'drawn'), f'{title}: expected {color}, got {got}'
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
    t.play(); t.wait_log('cover #1 mp3: made'); assert p.evaluate(LOCK)[1] == 'drawn'
    p.evaluate('back()'); t.play(); t.wait_log('cover #1 mp3: folder'); assert p.evaluate(LOCK)[1] == 'red'


def locked_art(b):
    # Covers for the next songs are found while the phone is locked, with nothing drawn on a canvas.
    t = T(b, [('A/1/01 One.mp3', 'a.mp3'), ('A/2/01 Two.mp3', 'p23.mp3'), ('A/3/01 Three.mp3', 'a.mp3'), ('A/4/01 Four.flac', 'p.flac'), ('A/1/folder.jpg', 'red.jpg')]).ready(); p = t.page
    p.click('[data-t=artists]'); p.locator('.ar').first.click(); p.locator('.artist .tr').first.click(); t.wait_log('playing #1'); p.wait_for_timeout(700)
    p.evaluate("() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); HTMLCanvasElement.prototype.getContext = () => { throw new Error('locked') }; window.seen = {}; }")
    end = time.time() + 40; seen = {}
    while 'end of list' not in t.log():
        m = p.evaluate("[navigator.mediaSession.metadata?.title, navigator.mediaSession.metadata?.artwork?.length || 0]"); seen[m[0]] = m[1]
        assert time.time() < end, t.log(); p.wait_for_timeout(100)
    assert len(seen) == 4 and all(seen.values()), (seen, t.log()); assert 'drawing failed' not in t.log() and 'cover: inside failed' not in t.log(), t.log()
    assert t.log().count(', ready') >= 3, 'covers were not ready before their songs\n' + t.log()


def covers(b):
    """Covers show up while browsing, each album is only looked into once, and only small pieces are read."""
    lib = [('A/Inside/01 One.mp3', 'plong.mp3'), ('A/Later/01 One.mp3', 'a.mp3'), ('A/Later/02 Two.mp3', 'p23.mp3'), ('B/None/01 One.mp3', 'long.mp3'), ('B/Four/01 One.m4a', 'plong.m4a'),
           ('B/Flac/01 One.flac', 'p.flac'), ('C/Folder/01 One.mp3', 'p23.mp3'), ('C/Folder/folder.jpg', 'red.jpg'), ('C/Bad/01 One.mp3', 'p23.mp3'), ('C/Bad/folder.jpg', 'blue.jpg'), ('C/loose.mp3', 'p23.mp3')]
    t = T(b, lib); t.fake.no_thumb.add('id:f9'); t.ready(); p = t.page
    color = """async () => { const out = {}; for (const a of document.querySelectorAll('.albums .al')) { const i = a.querySelector('img'); let c = 'made'; if (i) { await i.decode(); const x = document.createElement('canvas'); x.width = x.height = 1; const g = x.getContext('2d'); g.drawImage(i, 0, 0, 1, 1); const [r, q, l] = g.getImageData(0, 0, 1, 1).data; c = `${r > 128 ? 'red' : q > 128 ? 'lime' : 'blue'} ${i.naturalWidth}`; } out[a.querySelector('b').textContent] = c; } return out; }"""
    want = {'Inside': 'lime 480', 'Later': 'lime 480', 'None': 'made', 'Four': 'lime 480', 'Flac': 'lime 480', 'Folder': 'red 480', 'Bad': 'lime 480', 'Other songs': 'made'}
    end = time.time() + 15
    while (got := p.evaluate(color)) != want: assert time.time() < end, f'{got}\n{t.log()}'; p.wait_for_timeout(100)
    assert not [r for r in t.fake.reads if r[1] == 'whole'], t.fake.reads
    none = sum(r[2] for r in t.fake.reads if r[0] == 'id:f3'); print(f'    read {none:,} bytes to learn that a song has no picture'); assert none < 70000
    p.wait_for_timeout(300); n = len(t.fake.reads); p.reload(); t.until("document.querySelectorAll('.albums .al img').length === 6"); p.wait_for_timeout(500); assert len(t.fake.reads) == n, 'looked again'
    # A lost connection is not taken for "no cover".
    t = T(b, lib[:1]); p = t.page
    p.evaluate("() => { const f = window.fetch; window.fetch = (u, o) => String(u).includes('content.') ? Promise.reject(new TypeError('x')) : f(u, o); window.back = () => { window.fetch = f } }")
    t.ready(); p.wait_for_timeout(500); assert p.locator('.albums .al .stand').count() == 1; p.evaluate('back()'); t.until("document.querySelector('.albums .al img')")


def faces(b):
    """Artists show their own picture, or else one of their covers, or else a letter; an artist's picture is never used as a cover."""
    t = T(b, [('A/artist.jpg', 'red.jpg'), ('A/One/01 One.mp3', 'plong.mp3'), ('B/Two/01 One.mp3', 'long.mp3'), ('B/Two b/01 One.mp3', 'plong.mp3'), ('B/Two b/artist.jpg', 'blue.jpg'),
              ('The C/Three/01 One.mp3', 'long.mp3')]).ready(); p = t.page
    color = """async (sel) => { const out = []; for (const a of document.querySelectorAll(sel)) { const i = a.querySelector('img'); let c = a.querySelector('.ini')?.textContent ?? 'made'; if (i) { await i.decode(); const x = document.createElement('canvas'); x.width = x.height = 1; const g = x.getContext('2d'); g.drawImage(i, 0, 0, 1, 1); const [r, q] = g.getImageData(0, 0, 1, 1).data; c = `${r > 128 ? 'red' : q > 128 ? 'lime' : 'blue'} ${i.naturalWidth}`; } out.push(c); } return out; }"""
    def want(sel, w):
        end = time.time() + 15
        while (got := p.evaluate(color, sel)) != w: assert time.time() < end, f'{sel}: {got}\n{t.log()}'; p.wait_for_timeout(100)
    p.click('[data-t=artists]'); want('.artists .ar', ['red 320', 'lime 480', 'C'])
    p.click('[data-t=albums]'); want('.albums .al', ['lime 480', 'made', 'lime 480', 'made'])
    p.click('[data-t=artists]'); p.locator('.artists .ar').first.click(); want('.artist .sc > .face', ['red 320'])
    p.click('[data-t=search]'); p.fill('#q', 'the c'); want('.search .hit', ['C', 'made'])
    p.wait_for_timeout(300); n = len(t.fake.reads); p.reload(); t.until("document.querySelector('.albums .al img')"); p.click('[data-t=artists]'); want('.artists .ar', ['red 320', 'lime 480', 'C']); assert len(t.fake.reads) == n, 'looked again'
    assert not t.errors, t.errors


def saved(b):
    """An album saved on the device plays with no connection at all, the app opens without one, and removing it frees the space."""
    docs = WORK.parent.parent / 'docs'; listed = set(re.findall(r"'([^']+\.(?:html|css|webmanifest|png))'", (docs / 'sw.js').read_text())) | {f'js/{n}.js' for n in re.search(r"\.\.\.\[([^\]]+)\]\.map", (docs / 'sw.js').read_text())[1].replace("'", '').replace(' ', '').split(',')}
    real = {str(f.relative_to(docs)) for f in docs.rglob('*') if f.is_file() and f.name not in ('sw.js', '.DS_Store')}; assert listed == real, f'sw.js lists {sorted(listed ^ real)} differently from docs/'
    t = T(b, TEN + [('Band/Album/folder.jpg', 'red.jpg'), ('Other/Two/01 Aaa.mp3', 'long.mp3')]).ready(); p = t.page
    p.locator('.albums .al').first.click(); assert t.text('.album .meta .dim') == '12 songs'; p.click('.album .dl'); t.until("/· Saved on this device$/.test(document.querySelector('.album .meta .dim').textContent)", 30000)
    whole = [r for r in t.fake.reads if r[1] == 'whole']; assert len(whole) == 12, whole; assert p.locator('.album .line.here').count() >= 5; assert p.get_attribute('.album .dl', 'aria-pressed') == 'true'
    p.click('[data-t=lists]'); assert '12 songs' in t.text('.lists .alrow >> nth=1'), t.text('.lists')
    end = time.time() + 20
    while not (kept := p.evaluate("Boolean(navigator.serviceWorker && navigator.serviceWorker.controller)")) and time.time() < end: p.wait_for_timeout(200)
    assert kept or sys.argv[1] == 'webkit', "the app's offline copy never took over\n" + t.log()
    # No connection of any kind: the app still opens, and the saved album plays from the device.
    t.ctx.set_offline(True); m = len(t.fake.media)
    if kept: p.reload(); t.until("document.querySelector('.albums .al')", 10000)
    else: print('    this browser would not keep the offline copy under the test certificate; opening without a connection was not tested')
    assert not p.evaluate('navigator.onLine')
    t.play(); t.wait_log('finished #3', secs=40); assert len(t.fake.media) == m, 'asked Dropbox for a saved song'; assert 'cover #1 mp3: saved' in t.log(), t.log()
    assert p.evaluate("document.getElementById('audio').src").startswith('blob:')
    # A song that is not on the device gives way to the next one that is.
    p.click('[data-t=songs]'); p.locator('.songs .tr').first.click(); t.until("/only the songs saved/.test(document.getElementById('notices').textContent)"); t.wait_log('saved only')
    t.until("document.querySelector('#mini .cap b').textContent === 'Song 1'"); p.locator('#mini .pp').click()
    # Back on a connection: remove it again.
    t.ctx.set_offline(False); p.click('[data-t=lists]'); p.locator('.lists .alrow', has_text='Saved on this device').click(); assert p.locator('.kept .line').count() == 12
    p.on('dialog', lambda d: d.accept()); p.locator('#notices button').first.click(); p.click('.kept .add'); p.locator('.act', has_text='Remove all').click(); t.until("!document.querySelector('.kept .line')")
    assert p.evaluate("new Promise((ok) => { const r = indexedDB.open('vinyl'); r.onsuccess = () => { const q = r.result.transaction('saved').objectStore('saved').getAllKeys(); q.onsuccess = () => ok(q.result.filter((k) => !k.startsWith('cover ')).length); }; })") == 0
    errs = [e for e in t.errors if 'ERR_INTERNET_DISCONNECTED' not in e and 'Failed to load resource' not in e]; assert not errs, errs


def nope(b):
    """Thumbs down: one tap leaves a song out for the day, two mark it never play, and both are skipped by anything that plays by itself."""
    t = T(b, [(f'Band/Album/{n:02} Song {n}.mp3', 'long.mp3') for n in range(1, 6)]).ready(); p = t.page; now = "document.querySelector('#mini .cap b').textContent"
    t.play(); p.click('#mini .open'); assert t.text('#np .nope') == 'Not now'
    p.click('#np .nope'); assert t.text('#np .nope') == 'Not today'; t.until("document.querySelector('#np h1').textContent === 'Song 2'", 6000)      # one tap: moves on by itself
    p.click('#np .nope'); p.click('#np .nope'); assert t.text('#np .nope') == 'Never'; t.until("document.querySelector('#np h1').textContent === 'Song 3'", 6000)  # two taps
    p.click('#np .nope'); p.click('#np .nope'); p.click('#np .nope'); assert t.text('#np .nope') == 'Not now'; p.wait_for_timeout(3000); assert t.text('#np h1') == 'Song 3'   # a third tap takes it back
    p.click('#np .hide'); assert p.evaluate("[...document.querySelectorAll('.album .line.out')].map((d) => d.querySelector('.tt b').textContent)") == ['Song 1', 'Song 2']
    p.click('[data-t=lists]'); assert 'Never play' in t.text('.lists') and '1 song to delete' in t.text('.lists'), t.text('.lists')
    # It survives closing the app, and Play starts after the songs that are left out.
    p.reload(); t.until("document.querySelector('.albums .al')"); p.locator('.albums .al').first.click(); p.locator('.album .pill.go').click(); t.until(f"{now} === 'Song 3'")
    p.locator('.album .tr').nth(1).click(); t.until(f"{now} === 'Song 2'")                                                                                 # tapped directly, it still plays
    copy = json.loads(p.evaluate("import('/js/lists.js').then(async (m) => { const l = new m.Lists(); await l.open(); return l.neverText(); })")); assert [s['path'] for s in copy['never']] == ['/band/album/02 song 2.mp3'], copy
    p.locator('.album .line', has_text='Song 2').locator('.more').click(); p.locator('.act', has_text='Allow this song again').click(); p.click('[data-t=lists]'); t.until("!/Never play/.test(document.querySelector('.lists').textContent)")
    assert not t.errors, t.errors


def songs(b):
    t = T(b, [('The B/One/01 The Apple.mp3', 'a.mp3'), ('C/Two/01 (Zebra).mp3', 'a.mp3'), ('C/Two/02 Élan.mp3', 'a.mp3'), ('D/Three/01 99 Reds.mp3', 'a.mp3'), ('D/Three/02 banana.mp3', 'a.mp3')]).ready(); p = t.page
    p.click('[data-t=songs]'); assert p.locator('.songs .tt b').all_inner_texts() == ['99 Reds', 'The Apple', 'banana', 'Élan', '(Zebra)']; assert 'The B · One' in t.text('.songs') and t.text('#jump') == '#'
    p.locator('.songs .tr').nth(1).click(); t.wait_log('playing #2'); p.click('#mini .open'); p.click('#np .up'); assert p.locator('.sheet .tt b').all_inner_texts() == ['banana', 'Élan', '(Zebra)']; p.click('.shut'); p.click('#np .hide')
    p.click('.songs .pill'); p.click('#mini .open'); p.click('#np .up'); assert p.locator('.sheet .tt b').count() == 4; assert not t.errors, t.errors


def playlists(b):
    lib = [(f'Band {c}/One/{n:02} {c}{n}.mp3', 'a.mp3') for c in 'ABC' for n in range(1, 5)] + [('Café Tacvba/Ré/01 El Baile y el Salón.mp3', 'a.mp3'), ('The Rolling Tones/Hits/03 A Very Long Song Title That Was.mp3', 'a.mp3')]
    from_dropbox = json.dumps({'favorites': [{'artist': 'Band B', 'album': 'One', 'title': 'B2'}], 'playlists': [{'name': 'Road', 'songs': [{'artist': 'band c', 'title': 'C1 (feat. Someone)'}, {'artist': 'Nobody', 'title': 'Missing <b>One</b>'}, {'artist': 'Cafe Tacvba', 'title': 'El baile y el salon'}, {'artist': 'Rolling Tones', 'title': 'A Very Long Song Title That Was Cut Off Here'}]}, {'name': 'Nope', 'songs': [{'artist': 'x', 'title': 'y'}]}]})
    genres = json.dumps({'genres': {'band a': ['Rock', 'Folk'], 'band b': ['Rock'], 'band c': ['Rock'], 'cafe tacvba': ['Rock']}})
    (WORK / 'pl.json').write_text(from_dropbox); (WORK / 'gen.json').write_text(genres)
    t = T(b, lib + [('Playlists/From my Mac.json', 'pl.json'), ('Playlists/genres.json', 'gen.json')]).ready(); p = t.page; answers = []; p.on('dialog', lambda d: d.accept(answers.pop(0)) if d.type == 'prompt' else d.accept())
    names = lambda s='.plist': p.locator(f'{s} .tt b').all_inner_texts(); lists = lambda: p.locator('.lists .cap').all_inner_texts()
    more = lambda song, act: (p.locator('.screen:not([hidden]) .line', has_text=song).locator('.more').last.click(), p.locator('.sheet .act', has_text=act).first.click())
    # Favorites: from a song's menu and from the playing song
    p.click('[data-t=artists]'); p.locator('.ar').first.click(); more('A2', 'Add to Favorites'); assert p.locator('.line.fav').count() == 1 and 'A2' in t.text('.line.fav')
    p.locator('.artist .tr', has_text='A3').click(); t.wait_log('playing #3'); p.click('#mini .open'); assert p.get_attribute('.like', 'aria-pressed') == 'false'; p.click('.like'); assert p.get_attribute('.like', 'aria-pressed') == 'true'; p.click('#np .hide')
    p.click('[data-t=lists]'); assert lists()[0] == 'Favorites\n2 songs', lists(); assert 'only on this device' in t.text('.lists'); p.locator('.lists .alrow').first.click(); assert names() == ['A3', 'A2']; more('A2', 'Remove from Favorites'); assert names() == ['A3']; p.click('#back')
    # A playlist made by hand
    answers += ['Mine <i>']; p.locator('.lists .pill', has_text='New').click(); assert t.text('.plist h1') == 'Mine <i>' and 'Tap ⋯' in t.text('.plist'); p.click('[data-t=artists]'); p.locator('.ar').nth(1).click()
    for s in ('B1', 'B3', 'B4', 'B1'): more(s, 'Add to a playlist'); p.locator('.sheet .act', has_text='Mine').click()
    assert 'Already in' in t.text('#notices'); p.click('[data-t=albums]'); p.locator('.albums .al').nth(2).click(); p.click('.album .add'); p.locator('.sheet .act', has_text='Mine').click(); p.click('[data-t=lists]'); assert 'Mine <i>\n7 songs' in lists(), lists()
    p.locator('.alrow', has_text='Mine').click(); assert names() == ['B1', 'B3', 'B4', 'C1', 'C2', 'C3', 'C4']; more('C2', 'Remove from this playlist'); assert 'C2' not in names()
    # Putting it in order, by dragging and by keyboard
    p.click('.plist .add'); p.locator('.act', has_text='Change the order').click(); g = p.locator('.edit', has_text='B1').locator('.grip').bounding_box(); x, y = g['x'] + 20, g['y'] + 20; p.mouse.move(x, y); p.mouse.down(); p.mouse.move(x, y + 70); p.mouse.move(x, y + 140); p.mouse.up(); assert names()[:3] == ['B3', 'B4', 'B1'], names()
    p.locator('.edit', has_text='C4').locator('.grip').press('ArrowUp'); assert names() == ['B3', 'B4', 'B1', 'C1', 'C4', 'C3'], names(); p.locator('.pill', has_text='Done').click()
    p.locator('.plist .tr').nth(1).click(); t.until("document.querySelector('#mini .cap b').textContent === 'B4'"); p.click('#mini .open'); p.click('#np .up'); assert p.locator('.sheet .tt b').all_inner_texts() == ['B1', 'C1', 'C4', 'C3']; p.click('.shut'); p.click('#np .hide')
    answers += ['Renamed']; p.click('.plist .add'); p.locator('.act', has_text='Rename').click(); assert t.text('.plist h1') == 'Renamed'; p.click('#back')
    # Brought in from Dropbox: names written differently still match, and missing songs are kept but set apart
    p.locator('.alrow', has_text='From my Mac').click(); p.locator('.choose').wait_for(); got = p.locator('.choose .cap').all_inner_texts(); assert got == ['Favorites\n1 song', 'Road\n3 of 4 songs in your music', 'Nope\n0 of 1 song in your music'], got
    p.locator('.choose .pill', has_text='Add all 2').click(); p.click('#back'); assert lists()[0] == 'Favorites\n2 songs' and 'Road\n3 songs' in lists(), lists()
    p.locator('.alrow', has_text='Road').click(); assert names() == ['C1', 'El Baile y el Salón', 'A Very Long Song Title That Was'], names(); p.locator('.pill', has_text='missing').click(); assert names()[1] == 'Missing <b>One</b>' and p.locator('.plist .tt b b').count() == 0; p.click('#back')
    # Mixes: by genre, from favorites, and like a song
    p.locator('.lists .pill', has_text='Make a mix').click(); acts = p.locator('.sheet .act').all_inner_texts(); assert acts == ['From everything', 'From my favorites'], acts; p.locator('.act', has_text='favorites').click(); assert t.text('.plist h1') == 'Favorites mix'; n = names(); assert len(n) == len(set(n)) == 8, n
    more(n[0], 'Make a mix like this'); assert t.text('.plist:not([hidden]) h1') == f'Like {n[0]}'; m = names('.plist:not([hidden])'); assert m[0] == n[0] and len(set(m)) == len(m) == 13, m
    p.locator('.plist:not([hidden]) .add').click(); p.locator('.act', has_text='Delete').click(); assert t.text('.plist:not([hidden]) h1') == 'Favorites mix'
    # A copy to a file and back; other kinds of file
    p.click('[data-t=lists]'); all_lists = lists()
    p.evaluate("() => { const f = URL.createObjectURL; URL.createObjectURL = (x) => { x.text().then((v) => { window.copied = v; }); return f.call(URL, x); } }")
    with p.expect_download() as d: p.locator('.keep .pill').click()
    t.until('Boolean(window.copied)'); copy = p.evaluate('copied')
    if not os.environ.get('ONE_PROCESS'): assert d.value.path().read_text() == copy  # that mode cancels every download, on any page
    assert re.match(r'Playlists 20\d\d-\d\d-\d\d\.json', d.value.suggested_filename) and len(json.loads(copy)['playlists']) == 3; assert 'only on this device' not in t.text('.lists')
    def bring(name, body):
        p.click('[data-t=lists]'); p.locator('.lists .add').click()
        with p.expect_file_chooser() as c: p.locator('.act', has_text='Bring in').click()
        c.value.set_files({'name': name, 'mimeType': 'application/octet-stream', 'buffer': body})
    for name, body in (('Old.m3u8', '#EXTM3U\n#PLAYLIST:From M3U\n#EXTINF:3,Band A - A1\n/Volumes/x/Band A/One/01 A1.mp3\nfile:///x/Band%20B/One/02%20B2.mp3\n'.encode()), ('Tabs.txt', '\ufeffName\tArtist\tAlbum\rA1\tBand A\tOne\rB2\tBand B\tOne\r'.encode('utf-16-le')), ('Comma.csv', b'"Track Name","Artist Name(s)"\n"A1","Band A, Other"\n"B2","Band B"\n'), ('Plain.txt', b'1. Band A - A1\nBand B \xe2\x80\x93 B2\n')):
        bring(name, body); p.locator('.choose').wait_for(); assert '2 songs' in t.text('.choose .cap i'), (name, t.text('.choose')); p.locator('.choose .alrow').click(); assert 'Added' in t.text('.choose .cap i')
    bring('bad.json', b'{oops'); t.until("/damaged/.test(document.getElementById('notices').textContent)"); p.click('[data-t=lists]'); assert {'From M3U\n2 songs', 'Tabs\n2 songs', 'Comma\n2 songs', 'Plain\n2 songs'} <= set(lists()), lists()
    # They outlive closing the app and signing out, and the copy restores them without doubling anything
    before = lists(); p.reload(); t.until("document.querySelector('.albums .al')"); p.click('[data-t=lists]'); t.until("document.querySelectorAll('.lists .alrow').length > 3"); assert lists() == before
    t.press('signout'); t.until("!document.getElementById('signin').hidden"); t.ready(); p.click('[data-t=lists]'); assert lists() == before, lists(); bring('back.json', copy.encode()); p.locator('.pill', has_text='Add all').click(); p.click('#back'); assert lists() == before, lists()
    assert not re.search(r'Band|Road|Mine|Renamed|Tacvba|A1|Mac', t.log().split('Mozilla')[0] + ''.join(t.log().split('Safari')[-1:])), 'private text in log'
    p.locator('.alrow', has_text='Renamed').click(); p.click('.plist .add'); p.locator('.act', has_text='Delete').click(); assert 'Renamed' not in t.text('.lists'); assert not [e for e in t.errors if '400' not in e], t.errors


def resume(b):
    """The queue and the place in the song come back after the app is closed."""
    t = T(b, [(f'Band/Album/{n:02} Song {n}.mp3', 'long.mp3') for n in range(1, 6)]).ready(); p = t.page; t.play(2); t.wait_log('playing #3'); p.evaluate("document.getElementById('audio').currentTime = 20"); p.wait_for_timeout(700); p.click('#mini .pp'); t.wait_log('paused by you')
    p.reload(); t.until("document.querySelector('#mini .cap b')?.textContent === 'Song 3'"); assert p.evaluate("document.getElementById('audio').paused"); p.click('#mini .open'); assert t.text('#np .a').startswith('0:2'), t.text('#np .a')
    p.click('#np .up'); assert p.locator('.sheet .tt b').all_inner_texts() == ['Song 4', 'Song 5']; p.click('.shut'); p.click('#np .pp'); t.wait_log('playing #3'); t.until("document.getElementById('audio').currentTime > 20"); assert not t.errors, t.errors


def big(b):
    files = [(f'{"ABCDEFGHIJKLMNOPQRSTUVWXYZ"[n // 160 % 26]}rtist {n // 160:03}/Älbum {n // 16:04}/{n % 16 + 1:02} Sóng {n}.mp3', 'a.mp3', 5_000_000 + n) for n in range(16000)]
    t = T(b, files).ready(); p = t.page; print('   ', *re.findall(r'(?:listed|showing) .*', t.log()), sep=' | '); assert 'showing 16000 tracks' in t.log()
    frames = """s => new Promise(done => { const e = document.querySelector(s), t = []; let l = performance.now(), n = 0; const f = () => { const a = performance.now(); t.push(a - l); l = a; e.scrollTop += 70; if (++n < 150) requestAnimationFrame(f); else { t.sort((x, y) => x - y); done([t[75], t[142], document.querySelectorAll('#stage *').length].map(Math.round)); } }; requestAnimationFrame(f); })"""
    for tab in ('albums', 'artists', 'songs'):
        p.click(f'[data-t={tab}]'); r = p.evaluate(frames, f'.{tab} .sc'); print(f'    scrolling {tab}: usual frame {r[0]} ms, slowest twentieth {r[1]} ms, {r[2]} elements on the page'); assert r[1] < 50 and r[2] < 700, r
    p.click('[data-t=albums]'); p.locator('#jump').evaluate('e => e.click()'); p.locator('.abc button', has_text='T').click(); assert t.text('#jump') == 'T'; p.wait_for_timeout(100); assert 'Trtist' in t.text('.albums')
    y = p.evaluate("document.querySelector('.albums .sc').scrollTop"); p.evaluate("[...document.querySelectorAll('.albums .al')].find(e => e.getBoundingClientRect().top > 100).click()"); p.click('#back'); assert p.evaluate("document.querySelector('.albums .sc').scrollTop") == y, 'lost its place'
    p.click('[data-t=search]'); p.fill('#q', 'song 1599'); p.locator('.search .more').first.wait_for(); t.press('mix'); t.wait_log('playing #1')
    t0 = time.time(); p.reload(); t.until("document.querySelector('.albums .al')"); print(f'    opens to the albums again in {time.time() - t0:.1f}s'); assert not t.errors, t.errors


def looks(b):
    """Day and night: readable text, big enough buttons, a mini player that stays put, and no technical words."""
    lib = [(f'{a}/{al}/{n:02} {s}.mp3', 'long.mp3') for a, al in (('The Amber Ghosts', 'Letters from Port Clement'), ('Åkerman Orchestra', 'Wild Orchards'), ('Cleo Finch', 'Live at the Junction City Ballroom'), ('Marlow Pike', 'Tide & Kettle'), ('Zoë Halloran', 'Salt River')) for n, s in enumerate(('Fort Abner Blues', 'When the Engine Comes Home', 'Zoë’s Ghost', 'Last Coyote Out', 'Tallgrass Song', 'Velvet Heart'), 1)]
    t = T(b, lib + [('Cleo Finch/Live at the Junction City Ballroom/folder.jpg', 'blue.jpg'), ('Zoë Halloran/Salt River/folder.jpg', 'red.jpg')]).ready(); p = t.page; bad = []; out = WORK / 'shots'; out.mkdir(exist_ok=True)
    text = """() => { const L = c => { const v = c.match(/[\\d.]+/g).slice(0, 3).map(x => x / 255).map(x => x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; }, out = [], w = document.createTreeWalker(document.getElementById('app'), 4); let n;
      while (n = w.nextNode()) { if (!n.data.trim()) continue; const e = n.parentElement, b = e.getBoundingClientRect(); if (!b.width || b.bottom < 1 || b.top > innerHeight || e.closest('.cov,:disabled')) continue; const s = getComputedStyle(e), h = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); if (!h || !(h === e || e.contains(h) || h.contains(e))) continue;
        let g = e, bg; while (g && /^(rgba\\(.*, 0\\)|transparent)$/.test(bg = getComputedStyle(g).backgroundColor)) g = g.parentElement; const x = L(s.color), y = L(bg), r = (Math.max(x, y) + .05) / (Math.min(x, y) + .05), f = parseFloat(s.fontSize), need = f >= 24 || (f >= 18.6 && s.fontWeight >= 700) ? 3 : 4.5; if (r < need || f < 14) out.push([n.data.slice(0, 20), +r.toFixed(1), f]); } return out; }"""
    small = """() => [...document.querySelectorAll('#app button:not(:disabled),#app input,#app a')].filter(b => { const r = b.getBoundingClientRect(), h = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return r.width && h && (b === h || b.contains(h)) }).map(b => [b.ariaLabel || b.textContent.slice(0, 20), b.offsetWidth, b.offsetHeight]).filter(b => b[1] < 44 || b[2] < 44)"""
    words = r'\b(log|debug|dropbox|token|cache|sync|error|kbps|mp3|m4a|flac|folder|record)s?\b'
    def see(name):
        for mode in ('light', 'dark'):
            p.emulate_media(color_scheme=mode); p.wait_for_timeout(350); p.screenshot(path=str(out / f'{mode}-{name}.png'))
            if (x := p.evaluate(text)): bad.append((mode, name, 'hard to read', x))
        if (x := p.evaluate(small)): bad.append((name, 'small buttons', x))
        if (x := re.findall(words, p.inner_text('#app'), re.I)): bad.append((name, 'technical words', x))
    p.wait_for_timeout(400); see('1-albums'); t.play(1); t.wait_log('playing #2'); assert t.text('#mini .cap') == 'When the Engine Comes Home\nÅkerman Orchestra', t.text('#mini .cap'); where = lambda: p.evaluate("JSON.stringify(document.querySelector('#mini').getBoundingClientRect())"); spots = {where()}; see('2-album')
    p.click('[data-t=artists]'); spots.add(where()); see('3-artists'); p.locator('.ar').nth(2).click(); spots.add(where()); see('4-artist'); p.click('[data-t=search]'); p.fill('#q', 'or'); p.locator('.search .more').first.wait_for(); spots.add(where()); see('5-search')
    p.click('#mini .open'); see('6-now-playing'); p.click('#np .up'); see('7-up-next'); p.click('.shut'); p.click('#np .hide'); t.play(1, 2); t.wait_log('playing #2', 2); p.click('#mini .open'); see('8-now-playing-cover'); p.click('#np .hide'); p.locator('.album:not([hidden]) .more').first.click(); see('9-more'); p.click('.shut')
    p.click('[data-t=songs]'); see('12-songs'); p.locator('.songs .more').nth(2).click(); p.locator('.act', has_text='Add to Favorites').click(); p.on('dialog', lambda d: d.accept('Sunday Drive')); p.locator('.songs .more').nth(4).click(); see('13-song-menu'); p.locator('.act', has_text='Add to a playlist').click(); p.locator('.act', has_text='New playlist').click(); p.wait_for_timeout(2800)
    p.locator('.songs .more').nth(6).click(); p.locator('.act', has_text='Make a mix').click(); see('14-playlist'); p.click('.plist .add'); p.locator('.act', has_text='Change the order').click(); see('15-order'); p.click('[data-t=lists]'); see('16-playlists'); p.locator('.lists .pill', has_text='Make a mix').click(); see('17-mix'); p.click('.shut')
    p.click('[data-t=albums]'); p.click('#jump', force=True) if p.locator('#jump.up').count() else p.locator('#jump').evaluate('e => e.click()'); see('10-jump'); p.click('.shut'); assert len(spots) == 1, spots
    p.set_viewport_size({'width': 1200, 'height': 800}); see('11-mac'); assert p.locator('.albums .shelf').first.locator('.al').count() <= 5
    # For each screenshot Playwright adds an empty <style> in WebKit only, which the site's policy refuses. Other scenarios would catch a refusal of our own.
    errs = [e for e in t.errors if not (sys.argv[1] == 'webkit' and e.startswith('Refused to apply a stylesheet'))]
    assert not bad, '\n'.join(map(str, bad)); assert not errs, errs


if __name__ == '__main__':
    prepare(); failed = 0
    with sync_playwright() as pw:
        b = lambda: pw.webkit.launch() if sys.argv[1] == 'webkit' else pw.chromium.launch(args=['--mute-audio', '--autoplay-policy=user-gesture-required', '--ignore-certificate-errors'] + (['--no-sandbox', '--single-process'] if os.environ.get('ONE_PROCESS') else []))
        for n in sys.argv[2:]:
            t0 = time.time()
            try: globals()[n](b); print(f'ok   {sys.argv[1]} {n} {time.time() - t0:.0f}s')
            except Exception: failed = 1; e = sys.exc_info()[1]; print(f'FAIL {sys.argv[1]} {n} lines {[f.lineno for f in traceback.extract_tb(e.__traceback__) if "run.py" in f.filename]}: {(m := str(e))[:300]}' + (f'\n...{m[-2500:]}' if len(m) > 300 else ''))
    sys.exit(failed)
