/**
 * Toast notifications — the non-blocking replacement for every alert().
 * Icons come from the inline SVG sprite (no emoticons per project rules).
 */
import { DOM } from './dom.js';

const TOAST_ICONS = {
  success: 'i-check',
  error: 'i-warn',
  warn: 'i-warn',
  info: 'i-info'
};
const MAX_TOASTS = 3;

function createSvgIcon(href) {
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('class', 'icon');
  icon.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#${href}`);
  icon.appendChild(use);
  return icon;
}

/**
 * Show a transient toast notification.
 * @param {string} message
 * @param {'info'|'success'|'warn'|'error'} [type]
 * @param {number} [timeoutMs] auto-dismiss delay (0 = sticky)
 */
export function showToast(message, type = 'info', timeoutMs = 4200) {
  if (!DOM.toastRegion) return;

  // Keep the stack short: drop the oldest toast beyond the cap.
  while (DOM.toastRegion.children.length >= MAX_TOASTS) {
    DOM.toastRegion.firstElementChild.remove();
  }

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.appendChild(createSvgIcon(TOAST_ICONS[type] || 'i-info'));

  const text = document.createElement('span');
  text.textContent = message; // textContent — never innerHTML with dynamic data
  toast.appendChild(text);

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'toast-close';
  close.setAttribute('aria-label', 'Dismiss notification');
  close.appendChild(createSvgIcon('i-x'));
  close.addEventListener('click', () => dismissToast(toast));
  toast.appendChild(close);

  DOM.toastRegion.appendChild(toast);

  if (timeoutMs > 0) {
    setTimeout(() => dismissToast(toast), timeoutMs);
  }
}

export function dismissToast(toast) {
  if (!toast.isConnected) return;
  toast.classList.add('leaving');
  toast.addEventListener('animationend', () => toast.remove(), { once: true });
}
