/**
 * Activity log modal: records system & SSE events with unread alert indicator
 * and one-click clipboard copy.
 */
import { DOM } from './dom.js';
import { showToast } from './toast.js';

export function log(message, type = 'info') {
  if (!DOM.consoleOutput) return;

  const last = DOM.consoleOutput.lastElementChild;
  if (last && last.dataset.msg === message) return;

  const line = document.createElement('div');
  line.className = `log-line log-${type}`;
  line.dataset.msg = message;
  line.textContent = `[${new Date().toLocaleTimeString()}] ${message}`;

  DOM.consoleOutput.appendChild(line);
  DOM.consoleOutput.scrollTop = DOM.consoleOutput.scrollHeight;

  if ((type === 'error' || type === 'warn') && DOM.logAlertDot && !DOM.logsModal?.open) {
    DOM.logAlertDot.classList.remove('hidden');
  }
}

export function clearLogs() {
  if (!DOM.consoleOutput) return;
  DOM.consoleOutput.innerHTML = '';
  if (DOM.logAlertDot) DOM.logAlertDot.classList.add('hidden');
  log('Logs cleared.', 'info');
}

export async function copyLogs() {
  if (!DOM.consoleOutput) return;
  const text = Array.from(DOM.consoleOutput.children)
    .map((el) => el.textContent)
    .join('\n');
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    showToast('Activity log copied to clipboard.', 'success');
  } catch (_) {
    showToast('Could not access clipboard.', 'warn');
  }
}
