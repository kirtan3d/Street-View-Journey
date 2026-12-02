/**
 * In-app confirmation dialog (native <dialog>) — replaces window.confirm.
 */
import { DOM } from './dom.js';

/**
 * Ask for confirmation through the cancel-confirmation dialog.
 * @returns {Promise<boolean>} true when the user confirms
 */
export function confirmCancelDialog() {
  return new Promise((resolve) => {
    const modal = DOM.confirmCancelModal;
    if (!modal) { resolve(false); return; }

    const onConfirm = () => { cleanup(); modal.close(); resolve(true); };
    const onDismiss = () => { cleanup(); modal.close(); resolve(false); };
    const onBackdropCancel = () => { cleanup(); resolve(false); };

    function cleanup() {
      DOM.confirmCancelBtn.removeEventListener('click', onConfirm);
      DOM.confirmCancelDismiss.removeEventListener('click', onDismiss);
      modal.removeEventListener('cancel', onBackdropCancel);
    }

    DOM.confirmCancelBtn.addEventListener('click', onConfirm);
    DOM.confirmCancelDismiss.addEventListener('click', onDismiss);
    // Escape key / native cancel event also means "keep going"
    modal.addEventListener('cancel', onBackdropCancel);
    modal.showModal();
    DOM.confirmCancelBtn.focus();
  });
}
