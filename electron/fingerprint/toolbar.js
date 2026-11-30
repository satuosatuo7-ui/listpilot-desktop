'use strict';
const $ = id => document.getElementById(id);
$('name').textContent = document.title;
$('form').addEventListener('submit', event => { event.preventDefault(); void window.fingerprintToolbar.navigate($('address').value); });
for (const action of ['back', 'forward', 'reload', 'home', 'privacy', 'close']) $(action).addEventListener('click', () => void window.fingerprintToolbar.command(action));
window.fingerprintToolbar.onState(state => {
  if ($('address') !== document.activeElement) $('address').value = state.url || '';
  $('back').disabled = !state.canBack; $('forward').disabled = !state.canForward;
  $('status').classList.toggle('loading', Boolean(state.loading));
  document.title = state.name || '浏览器环境'; $('name').textContent = state.name || '浏览器环境';
});
