import { voicePack, mb, type VoicePack } from '../audio/VoicePack';
import { h } from './dom';
import './resources.css';

const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2"/></svg>';

const secs = (s: number) => (s >= 90 ? `${Math.round(s / 60)} min` : `${Math.max(1, Math.round(s))} s`);

/** Progress line: "7.2 of 19 MB · 1.4 MB/s · 9 s left". */
function progressText(p: VoicePack) {
  if (p.state === 'installing') return `Installing… ${Math.round(p.installProgress * 100)}%`;
  const part = `${mb(p.done)} of ${mb(p.size)}`;
  if (p.state === 'paused') return `Paused · ${part}`;
  if (p.state === 'error') return `${p.error || 'Download failed'} · ${part}`;
  if (p.speed > 1000) return `${part} · ${(p.speed / 1e6).toFixed(1)} MB/s · ${secs((p.size - p.done) / p.speed)} left`;
  return `${part} · starting…`;
}

/**
 * One control block for the pack, used on the title screen (a card) and in Save data (a row).
 * Updates itself in place as the download moves, keeping keyboard / pad focus on its buttons.
 */
function packControl(mode: 'card' | 'row') {
  const p = voicePack;
  const btn = (k: string, label: string, cls: string, run: () => void) =>
    h(`button.ui-btn.small${cls}`, { 'data-k': `vp:${mode}:${k}`, type: 'button', onclick: run }, label);
  const b = {
    get: btn('get', 'Download', '.primary', () => void p.download()),
    later: btn('later', 'Later', '.ghost', () => p.later()),
    pause: btn('pause', 'Pause', '', () => p.pause()),
    resume: btn('resume', 'Resume', '.primary', () => void p.download()),
    retry: btn('retry', 'Retry', '.primary', () => void p.download()),
    cancel: btn('cancel', 'Cancel', '.ghost', () => void p.cancel()),
    remove: btn('remove', 'Remove', '.danger', () => void p.remove()),
  };
  const sizeEl = h('span.vp-size', {});
  const status = h('span.vp-status', { role: 'status', ariaLive: 'polite' });
  const fill = h('div.vp-fill', {});
  const barEl = h('div.vp-bar', { role: 'progressbar', ariaLabel: 'HD voices download', ariaValuemin: '0', ariaValuemax: '100' }, fill);
  const acts = h('div.vp-acts', {}, ...Object.values(b));
  const el = h(`div.vp.vp-${mode}`, {},
    h('div.vp-head', {},
      h('span.vp-icon', { html: ICON }),
      h('div.vp-titles', {},
        mode === 'card' ? h('span.vp-kicker', {}, 'Optional download') : null,
        h('b.vp-title', {}, 'HD voices'),
      ),
      sizeEl),
    h('p.vp-about', {}, 'Six Indian street voices instead of two: uncles, aunties, young guys, drivers, didis, kids. Clearer 48 kHz audio and a new metro announcer.'),
    barEl, status, acts);
  let doneAt = 0;
  let seen = false;
  const update = () => {
    if (el.isConnected) seen = true;
    else if (seen) {
      // Gone from the page (the menu re-rendered): stop listening.
      off();
      return;
    }
    const s = p.state;
    const busy = s === 'downloading' || s === 'paused' || s === 'installing' || s === 'error';
    const shown: (keyof typeof b)[] =
      s === 'downloading' ? ['pause', 'cancel'] : s === 'paused' ? ['resume', 'cancel'] : s === 'error' ? ['retry', 'cancel'] : s === 'installing' ? []
      : s === 'installed' ? (mode === 'row' ? ['remove'] : []) : mode === 'card' ? ['get', 'later'] : ['get'];
    const focused = el.contains(document.activeElement);
    for (const [k, node] of Object.entries(b)) node.hidden = !shown.includes(k as keyof typeof b);
    if (focused && (document.activeElement as HTMLElement).hidden) b[shown[0]]?.focus({ preventScroll: true });
    sizeEl.textContent = p.size ? mb(p.size) : '';
    const frac = s === 'installed' ? 1 : s === 'installing' ? 1 : p.size ? p.done / p.size : 0;
    fill.style.width = `${(frac * 100).toFixed(1)}%`;
    barEl.ariaValueNow = String(Math.round(frac * 100));
    barEl.hidden = !busy;
    el.dataset.state = s;
    status.textContent = busy ? progressText(p) : s === 'installed' ? (mode === 'card' ? 'Installed. The streets sound new.' : `Installed · ${mb(p.size)} · in use`) : s === 'checking' ? 'Checking…' : mode === 'row' ? 'Not installed · built-in voices in use' : '';
    status.hidden = !status.textContent;
    if (mode === 'card' && s === 'installed' && !doneAt) {
      doneAt = performance.now();
      setTimeout(() => el.classList.add('vp-out'), 3500);
      setTimeout(() => el.remove(), 4000);
    }
    if (mode === 'card' && !p.offer && s !== 'installed') el.remove();
  };
  const off = p.on(update);
  update();
  return el;
}

/** The title-screen card, or null when there's nothing to offer. */
export function titleResourcesCard(): HTMLElement | null {
  if (!voicePack.offer) {
    // The manifest may still be on its way: add the card when it lands, if the title is still up.
    if (voicePack.state === 'checking') {
      const slot = h('div.vp-slot', {});
      const off = voicePack.on(() => {
        if (voicePack.state === 'checking') return;
        off();
        if (slot.isConnected && voicePack.offer) slot.replaceWith(packControl('card'));
      });
      return slot;
    }
    return null;
  }
  return packControl('card');
}

/** The Save data screen's entry: status, download / pause / remove. */
export function dataResourcesRow(): HTMLElement {
  if (!('caches' in window)) return h('span', { hidden: true });
  return h('section.vp-section', {}, h('h3.ui-group', {}, 'Downloads'), packControl('row'));
}
