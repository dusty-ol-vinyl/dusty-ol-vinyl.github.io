// One persistent <audio> element. Track changes run inside media events, never timers.
import { log } from './log.js';
import { NetworkError, SignInError } from './auth.js';
import { temporaryLink } from './dropbox.js';
import { saveState } from './stops.js';

const LINK_MAX_AGE = 3.5 * 3600e3; // Dropbox links last about 4 hours
const MAX_SKIPS = 5;

export class Player {
  constructor(audio, { onChange, onNotice, onQueue, art, saved }) {
    this.audio = audio; this.art = art; this.saved = saved; this.told = false; this.onChange = onChange; this.onNotice = onNotice; this.onQueue = onQueue;
    this.queue = []; this.order = null; this.i = -1; this.method = 'loop';
    this.want = false; this.phase = 'idle'; this.gen = 0;
    this.last = 0; this.moving = false; this.retriedAt = null; this.skips = 0;
    this.links = new Map(); this.pending = new Map(); this.nextTry = 0; this.dead = new Set(); this.pictured = new Set(); // dead: files Dropbox says it can't open
   
    this.finished = 0; this.finishedHidden = 0; this.endedAt = 0; this.beat = 0; this.lastTick = 0;
    this.still = 0; this.stillPos = -1; this.unlocked = false; this.recovering = false;

    // Tells iOS this is music, where the setting exists.
    try { if (navigator.audioSession) { navigator.audioSession.type = 'playback'; log('audioSession=playback'); } else log('audioSession not available'); } catch (e) { log(`audioSession failed: ${e.name}`); }

    const on = (t, f) => audio.addEventListener(t, f);
    on('playing', () => this.#playing());
    on('pause', () => this.#paused());
    on('ended', () => { log(`ended event (${this.method})`); if (this.want) this.#advance('ended'); });
    on('seeking', () => this.#checkWrap('seeking'));
    on('seeked', () => { this.moving = false; this.#position(); });
    on('timeupdate', () => this.#tick());
    on('loadedmetadata', () => this.#metadata());
    on('error', () => { if (audio.error && this.want) { log(`media error ${audio.error.code} on ${this.#tag()}`); this.#recover('error'); } });
    on('waiting', () => log(`waiting at ${this.last.toFixed(1)}s`));
    on('stalled', () => log(`stalled at ${this.last.toFixed(1)}s`));
    addEventListener('online', () => { log('online'); this.told = false; if (this.want && this.phase === 'network') this.#recover('online'); });
    addEventListener('offline', () => log('offline'));
    // Extra help only: nothing depends on this running in the background.
    setInterval(() => this.#watchdog(), 5000);
  }

  get track() { return this.queue[this.i] || null; }
  #tag(n = this.i) { return `#${n + 1} ${this.queue[n]?.ext ?? '?'}`; }
  #state(phase) {
    this.phase = phase; this.beat = Date.now();
    if (this.track) saveState({ id: this.track.id, i: this.i, title: this.track.title, pos: this.last, want: this.want, phase });
    this.onChange();
  }

  setMethod(m) { this.method = m; this.audio.loop = m === 'loop'; log(`method: ${m}`); }

  // ---- things the listener asks for ----
  // order: the unshuffled list, when the queue is a shuffled one.
  playFrom(queue, i, order = null) {
    this.queue = queue.slice(); this.order = order; this.finished = this.finishedHidden = 0; this.skips = 0; this.dead.clear(); this.pictured.clear();
    for (const [id, l] of this.links) if (l.local) { this.links.delete(id); this.saved.forget(id); }
    this.#keep(); this.#unlock(); this.#go(i, 'tap'); this.art.prepare(queue.slice(i));
  }
  // Puts back last time's queue without starting it.
  restore(queue, i, pos, order) { this.queue = queue; this.order = order; this.i = i; this.last = pos; this.phase = 'paused'; this.cover = this.art.ready(this.track); this.onChange(); }
  #keep() { this.onQueue?.({ ids: this.queue.map((t) => t.id), order: this.order?.map((t) => t.id) ?? null }); }
  play() {
    if (!this.track) return;
    this.#unlock();
    this.want = true;
    if (!this.audio.src || this.audio.error || this.phase === 'finished' || this.phase === 'network') { this.#go(this.i, 'play again', this.phase === 'finished' ? 0 : this.last); return; }
    this.#state('loading'); this.#start();
  }
  pause() { this.want = false; this.audio.pause(); log('paused by you'); this.#state('paused'); }
  next() { const n = this.#after(); if (n < this.queue.length) this.#go(n, 'next'); }
  prev() { if (this.audio.currentTime > 3 || this.i <= 0) this.seek(0); else this.#go(this.i - 1, 'previous'); }
  seek(t) {
    if (!Number.isFinite(t) || !this.audio.duration) return;
    this.moving = true; this.last = Math.min(t, this.audio.duration); this.audio.currentTime = this.last;
    log(`seek to ${this.last.toFixed(1)}s`);
  }

  // ---- the queue ----
  jump(i) { if (!this.queue[i]) return; this.skips = 0; this.#unlock(); this.#go(i, 'queue'); }
  addNext(t) { if (!this.track) return this.playFrom([t], 0); this.queue.splice(this.i + 1, 0, t); this.order?.push(t); return this.#queued(); }
  addLast(t) { if (!this.track) return this.playFrom([t], 0); this.queue.push(t); this.order?.push(t); return this.#queued(); }
  remove(i) { if (i <= this.i || !this.queue[i]) return; const [t] = this.queue.splice(i, 1); const k = this.order?.lastIndexOf(t) ?? -1; if (k >= 0) this.order.splice(k, 1); this.#queued(); }
  shuffle(on, mix) {
    const t = this.track; if (!t || on === Boolean(this.order)) return;
    if (on) { this.order = this.queue; this.queue = [t, ...mix(this.queue.filter((_, k) => k !== this.i))]; this.i = 0; } else { this.queue = this.order; this.order = null; this.i = Math.max(0, this.queue.indexOf(t)); }
    this.#queued();
  }
  #queued() { log(`queue changed: ${this.queue.length - this.i - 1} to come`); if (this.want) this.#prefetch(); this.#keep(); if (this.track) this.#state(this.phase); else this.onChange(); }

  // iOS allows later play() calls once the element has been used inside a tap.
  #unlock() { if (!this.unlocked) { this.unlocked = true; this.audio.load(); } }

  // ---- links ----
  // A saved song's address is on this device and does not run out.
  #ready(t) { const l = this.links.get(t.id); return l && (l.local ? this.saved.has(t.id) : Date.now() - l.at < LINK_MAX_AGE) ? l.url : null; }
  #here(t) { return Boolean(t && this.saved?.has(t.id)); }
  // The song after this one. With no connection at all, the next one that is saved on this device.
  #after(from = this.i) {
    if (navigator.onLine || !this.saved || this.#here(this.queue[from + 1])) return from + 1;
    const k = this.queue.findIndex((t, n) => n > from && this.#here(t));
    return k < 0 ? from + 1 : k;
  }
  #link(t, fresh = false) {
    if (!fresh && this.#ready(t)) return Promise.resolve(this.#ready(t));
    if (this.pending.has(t.id)) return this.pending.get(t.id);
    const p = (async () => {
      if (this.#here(t)) {
        if (fresh) this.saved.forget(t.id); // the old address failed
        const url = await this.saved.url(t.id); if (url) { this.links.set(t.id, { url, local: true, at: Date.now() }); return url; }
      }
      const url = await temporaryLink(t.id); this.links.set(t.id, { url, at: Date.now() }); return url;
    })().finally(() => this.pending.delete(t.id));
    this.pending.set(t.id, p);
    return p;
  }
  // Two ahead, so that skipping a bad track doesn't need a network call either.
  #prefetch() {
    const one = this.#after();
    for (const at of [one, this.#after(one)]) {
      const n = this.queue[at], held = Date.now() < this.nextTry && !this.#here(n);
      if (n && !this.pictured.has(n.id) && Date.now() >= this.nextTry) { this.pictured.add(n.id); this.art.get(n); } // once each; the current track asks again
      if (!n || this.#ready(n) || this.pending.has(n.id) || this.dead.has(n.id) || held) continue;
      this.#link(n).then(() => log(`link ready ${this.#tag(at)}`), (e) => {
        if (e instanceof NetworkError) this.nextTry = Date.now() + 15e3; else this.dead.add(n.id);
        log(`link failed ${this.#tag(at)}: ${e.constructor.name}`);
      });
    }
  }

  // ---- changing tracks ----
  async #go(i, why, pos = 0) {
    this.want = true; this.i = i; this.last = pos; this.retriedAt = null; this.cover = this.art.ready(this.track);
    const url = this.#ready(this.queue[i]);
    if (url) { this.#set(url, pos, why); return; }
    const g = ++this.gen;
    this.audio.pause(); this.#state('switching'); log(`fetching link ${this.#tag()} (${why})`);
    try {
      const u = await this.#link(this.queue[i]);
      if (g === this.gen) this.#set(u, pos, why);
    } catch (e) { if (g === this.gen) this.#linkFailed(e); }
  }

  #set(url, pos, why) {
    this.gen++; this.last = pos; this.startAt = pos; this.moving = false; this.still = 0;
    this.audio.loop = this.method === 'loop';
    this.audio.src = url;
    this.#state('switching'); log(`start ${this.#tag()} (${why})`);
    this.#start(); this.#metaInfo();
  }

  #start() {
    const g = this.gen;
    this.audio.play()?.catch((e) => {
      if (g !== this.gen || e.name === 'AbortError' || this.audio.error) return;
      log(`play() refused: ${e.name}`);
      if (e.name === 'NotAllowedError') { this.want = false; this.#state('refused'); this.onNotice('The sound was not allowed to start. Tap Play.'); }
    });
  }

  #advance(how) {
    this.finished++; if (document.hidden) this.finishedHidden++;
    this.skips = 0; this.endedAt = Date.now();
    log(`finished ${this.#tag()} by ${how} at ${this.last.toFixed(1)}s; ${this.finished} in a row`);
    const n = this.#after(); if (n >= this.queue.length) return this.#finish();
    const url = this.#ready(this.queue[n]);
    // Pausing, unlike ending, is reported to keep the iOS audio session open.
    if (how !== 'ended') this.audio.pause();
    if (!url) log('NEXT LINK NOT READY');
    this.#go(n, how);
  }
  #finish() { this.want = false; this.audio.pause(); log('end of list'); this.#state('finished'); }

  // In loop mode the element jumps from the end back to 0 instead of ending.
  #checkWrap(how) {
    const t = this.audio.currentTime;
    if (this.method !== 'loop' || !this.want || this.moving) return false;
    if (this.last > 1 && t < 0.75 && t < this.last - 0.5) { this.#advance(`wrap/${how}`); return true; }
    return false;
  }

  // ---- media events ----
  #tick() {
    const t = this.audio.currentTime, now = Date.now();
    if (this.moving || this.#checkWrap('timeupdate')) return;
    if (this.want && !this.audio.paused && this.lastTick && now - this.lastTick > 15e3) log(`no progress events for ${Math.round((now - this.lastTick) / 1000)}s`);
    this.lastTick = now;
    if (this.audio.readyState < 1) return;
    this.last = t;
    if (t > 1) this.skips = 0;
    if (this.retriedAt !== null && t - this.retriedAt > 5) this.retriedAt = null;
    if (this.want) this.#prefetch();
    if (now - this.beat > 5000 && this.want && !this.audio.paused) this.#state('playing'); else this.onChange();
  }
  #playing() {
    if (this.audio.paused) return; // a late event after a pause
    this.want = true; this.lastTick = Date.now();
    const gap = this.endedAt ? `, gap ${Date.now() - this.endedAt} ms` : ''; this.endedAt = 0;
    log(`playing ${this.#tag()}${gap}`);
    this.#handlers(); this.#position(); this.#state('playing'); this.#prefetch();
  }
  #paused() {
    if (!this.want || !this.audio.paused || this.audio.ended || this.audio.error || ['switching', 'network'].includes(this.phase)) return;
    // Reaching the end also fires "pause" just before "ended".
    if (this.method === 'plain' && this.audio.duration - this.audio.currentTime < 0.3) return;
    this.want = false; log(`PAUSED BY SOMETHING ELSE at ${this.last.toFixed(1)}s`); this.#state('interrupted');
  }
  #metadata() {
    const d = this.audio.duration, t = this.track;
    if (t && Number.isFinite(d)) {
      const k = Math.round(t.size * 8 / d / 1000);
      log(`${this.#tag()} length ${Math.round(d)}s, about ${k} kbps${t.ext === 'm4a' && k > 420 ? ' (probably lossless)' : ''}`);
    }
    if (this.startAt > 0) { this.moving = true; this.audio.currentTime = this.startAt; }
    this.#position();
  }

  // ---- trouble ----
  async #recover(why) {
    if (this.recovering || !this.track) return;
    if (why === 'error' && this.retriedAt !== null) {
      return this.audio.error?.code === 2 ? this.#network() : this.#skip('it could not be played');
    }
    this.recovering = true;
    const g = ++this.gen, pos = this.last;
    this.#state('switching'); log(`refreshing link ${this.#tag()} after ${why}`);
    try {
      const u = await this.#link(this.track, true);
      if (g === this.gen) { this.retriedAt = pos; this.#set(u, pos, 'retry'); }
    } catch (e) { if (g === this.gen) this.#linkFailed(e); } finally { this.recovering = false; }
  }
  #linkFailed(e) {
    log(`link failed: ${e.constructor.name}`);
    if (e instanceof NetworkError) { if (!this.#savedOnly()) this.#network(); }
    else if (e instanceof SignInError) { this.want = false; this.#state('signin'); this.onNotice(`Dropbox sign-in problem: ${e.message}`); }
    else this.#skip('Dropbox could not find or open it');
  }
  // With no connection at all, a song that is not on this device gives way to the next one that is.
  #savedOnly() {
    const n = this.#after(); if (navigator.onLine || !this.#here(this.queue[n])) return false;
    if (!this.told) { this.told = true; this.onNotice('No connection: playing only the songs saved on this device.'); }
    log(`no connection: on to saved ${this.#tag(n)}`); this.#go(n, 'saved only'); return true;
  }
  #network() {
    if (this.phase !== 'network') this.onNotice('Connection lost. Playback will try again when it returns.');
    this.still = 0; log('waiting for the connection'); this.#state('network');
  }
  #skip(reason) {
    log(`SKIPPED ${this.#tag()}`); this.onNotice(`Skipped “${this.track.title}”: ${reason}.`);
    if (++this.skips >= MAX_SKIPS) { this.want = false; this.audio.pause(); this.#state('bad'); this.onNotice('Stopped after five tracks in a row could not be played.'); return; }
    if (this.i + 1 >= this.queue.length) return this.#finish();
    this.#go(this.i + 1, 'skip');
  }
  #watchdog() {
    if (!this.want) { this.still = 0; return; }
    const t = this.audio.currentTime;
    this.still = t === this.stillPos || this.phase === 'network' ? this.still + 1 : 0;
    this.stillPos = t;
    if (this.still >= 4) { this.still = 0; log('no movement for 20s'); this.#recover('stall'); }
  }

  // ---- lock screen ----
  #metaInfo() {
    const t = this.track, tag = this.#tag(), known = this.art.ready(t);
    this.#show(t, known);
    if (known) { log(`cover ${tag}: ${known.kind}, ready`); return; }
    this.art.get(t).then((a) => { log(`cover ${tag}: ${a.kind}`); if (this.track === t) this.#show(t, a); });
  }
  #show(t, art) {
    this.cover = art; this.onChange();
    if (!('mediaSession' in navigator)) return;
    const d = { title: t.title, artist: t.artist, album: t.album };
    if (art?.url) d.artwork = [{ src: art.url, sizes: '640x640', type: art.url.slice(5, art.url.indexOf(';')) }];
    navigator.mediaSession.metadata = new MediaMetadata(d);
  }
  #handlers() {
    // Set again on every start: iOS is reported to ignore handlers set before sound begins.
    const ms = navigator.mediaSession; if (!ms) return;
    const set = (k, f) => { try { ms.setActionHandler(k, f); } catch { /* not supported here */ } };
    const say = (k, f) => (d) => { log(`lock screen: ${k}`); f(d); };
    set('play', say('play', () => this.play())); set('pause', say('pause', () => this.pause()));
    set('nexttrack', say('next', () => this.next())); set('previoustrack', say('previous', () => this.prev()));
    set('seekto', say('seek', (d) => this.seek(d.seekTime)));
    set('seekbackward', null); set('seekforward', null);
  }
  #position() {
    const a = this.audio, ms = navigator.mediaSession;
    if (!ms?.setPositionState || !Number.isFinite(a.duration) || !a.duration) return;
    try { ms.setPositionState({ duration: a.duration, playbackRate: 1, position: Math.min(a.currentTime, a.duration) }); } catch { /* cosmetic only */ }
  }
}
