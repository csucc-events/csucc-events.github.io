// Header and footer shared by every page: CSU identity from the letterhead seal.
import { h, $ } from './util.js';
import { APP_NAME } from './config.js';

export function shell(subtitle, right = null) {
  const top = h('header.top', h('div.top-in',
    h('a.seal', { href: './', title: APP_NAME }, h('img', { src: 'assets/img/csu-seal.png', alt: 'Caraga State University seal' })),
    h('div.brand', h('div.uni', 'Caraga State University'), h('div.app', subtitle)),
    h('div.spacer'),
    h('div.who', right)));
  const foot = h('footer.foot',
    h('div.motto', h('b', 'C'), 'ompetence · ', h('b', 'S'), 'ervice · ', h('b', 'U'), 'prightness'),
    h('div', `${APP_NAME} · Caraga State University`));
  document.body.prepend(top);
  document.body.append(foot);
  return { setRight(node) { const w = $('.who', top); w.replaceChildren(...(node ? [node] : [])); } };
}

// The service worker keeps the app working on a phone that loses its connection (facilitators).
export function registerWorker() {
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').then((r) => r.update().catch(() => {})).catch((e) => console.warn('Offline support is unavailable', e));
    // a newer version of the app arrived while this page was open: offer to reload (never reload by itself,
    // so a facilitator in the middle of a line is not interrupted)
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || document.getElementById('update-bar')) return;
      const bar = h('div', { id: 'update-bar', class: 'notice warn noprint', style: { position: 'fixed', top: '8px', left: '50%', transform: 'translateX(-50%)', zIndex: 90, display: 'flex', gap: '10px', alignItems: 'center', boxShadow: '0 6px 20px rgba(0,0,0,.2)' } },
        'A newer version of the app is ready.', h('button.btn.small', { onclick: () => location.reload() }, 'Reload'));
      document.body.append(bar);
    });
  }
}
