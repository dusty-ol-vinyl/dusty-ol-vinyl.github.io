// Remembers what playback was doing, so a stop can be explained after the fact.
const KEY = 'vinyl.state';
export const readState = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
export function saveState(s) { try { localStorage.setItem(KEY, JSON.stringify({ ...s, at: Date.now() })); } catch { /* storage blocked */ } }

const WHY = {
  interrupted: 'something else took over the sound, such as a call, Siri or another app, or headphones were disconnected',
  network: 'the connection to Dropbox was lost',
  refused: 'iOS would not let the app start the sound',
  signin: 'the Dropbox sign-in stopped working',
  bad: 'several tracks in a row could not be played',
  error: 'something unexpected went wrong in the app',
};

// reopened: true when the app was loaded afresh, false when it only came back on screen.
export function explain(s, reopened) {
  if (!s) return null;
  let why = WHY[s.phase];
  if (!why) {
    if (!s.want) return null; // paused, finished or never started
    if (s.phase === 'switching') why = 'iOS froze or closed the app while it was changing tracks';
    else if (reopened) why = 'the app was closed, either by you or by iOS';
    else why = 'iOS froze the app in the background';
  }
  const at = new Date(s.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const m = Math.floor((s.pos || 0) / 60), sec = String(Math.floor((s.pos || 0) % 60)).padStart(2, '0');
  return `“${s.title}” stopped at ${m}:${sec}, about ${at}. Likely reason: ${why}.`;
}
