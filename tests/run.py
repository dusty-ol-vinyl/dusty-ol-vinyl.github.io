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


def big(b):
    files = [(f'{"ABCDEFGHIJKLMNOPQRSTUVWXYZ"[n // 160 % 26]}rtist {n // 160:03}/Älbum {n // 16:04}/{n % 16 + 1:02} Sóng {n}.mp3', 'a.mp3', 5_000_000 + n) for n in range(16000)]
    t = T(b, files).ready(); p = t.page; print('   ', *re.findall(r'(?:listed|showing) .*', t.log()), sep=' | '); assert 'showing 16000 tracks' in t.log()
    frames = """s => new Promise(done => { const e = document.querySelector(s), t = []; let l = performance.now(), n = 0; const f = () => { const a = performance.now(); t.push(a - l); l = a; e.scrollTop += 70; if (++n < 150) requestAnimationFrame(f); else { t.sort((x, y) => x - y); done([t[75], t[142], document.querySelectorAll('#stage *').length].map(Math.round)); } }; requestAnimationFrame(f); })"""
    for tab in ('albums', 'artists'):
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
    p.click('[data-t=albums]'); p.click('#jump', force=True) if p.locator('#jump.up').count() else p.locator('#jump').evaluate('e => e.click()'); see('10-jump'); p.click('.shut'); assert len(spots) == 1, spots
    p.set_viewport_size({'width': 1200, 'height': 800}); see('11-mac'); assert p.locator('.albums .shelf').first.locator('.al').count() <= 5
    # For each screenshot Playwright adds an empty <style> in WebKit only, which the site's policy refuses. Other scenarios would catch a refusal of our own.
    errs = [e for e in t.errors if not (sys.argv[1] == 'webkit' and e.startswith('Refused to apply a stylesheet'))]
    assert not bad, '\n'.join(map(str, bad)); assert not errs, errs


if __name__ == '__main__':
    prepare(); failed = 0
    with sync_playwright() as pw:
        b = lambda: pw.webkit.launch() if sys.argv[1] == 'webkit' else pw.chromium.launch(args=['--mute-audio', '--autoplay-policy=user-gesture-required'] + (['--no-sandbox', '--single-process'] if os.environ.get('ONE_PROCESS') else []))
        for n in sys.argv[2:]:
            t0 = time.time()
            try: globals()[n](b); print(f'ok   {sys.argv[1]} {n} {time.time() - t0:.0f}s')
            except Exception: failed = 1; e = sys.exc_info()[1]; print(f'FAIL {sys.argv[1]} {n} lines {[f.lineno for f in traceback.extract_tb(e.__traceback__) if "run.py" in f.filename]}: {(m := str(e))[:300]}' + (f'\n...{m[-2500:]}' if len(m) > 300 else ''))
    sys.exit(failed)
