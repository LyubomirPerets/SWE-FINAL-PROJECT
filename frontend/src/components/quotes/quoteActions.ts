import { acceptQuote, declineQuote, deleteQuote, emailQuote, sendQuote } from '../../api/quotes';
import { formatDateTime } from '../../types/crm';
import type { Quote } from '../../types/quotes';
import type { ConfirmFn } from '../confirmContext';

interface Deps {
  /** Runs an action and shows the message it returns; '' shows nothing (e.g. on cancel). */
  act: (fn: () => Promise<string>) => void;
  confirm: ConfirmFn;
  /** Puts the changed quote back in the caller's list. */
  replace: (quote: Quote) => void;
  /** Called once the quote is deleted. */
  removed: () => void;
}

/** QuoteDetail's email, send, accept, decline and delete handlers for one quote. */
export function quoteActions(selected: Quote, { act, confirm, replace, removed }: Deps) {
  return {
    onEmail: () =>
      act(async () => {
        const { quote, sentTo } = await emailQuote(selected.id);
        replace(quote);
        return `${quote.number} emailed to ${sentTo.join(', ')}.`;
      }),
    onSend: () =>
      act(async () => {
        const { quote } = await sendQuote(selected.id);
        replace(quote);
        return `${quote.number} is marked as sent to ${quote.recipientName}.`;
      }),
    onAccept: (schedule?: { scheduledAt: string; assignedTo: number | null }) =>
      act(async () => {
        const { quote, job } = await acceptQuote(selected.id, schedule);
        replace(quote);
        return job
          ? `${quote.number} accepted. The visit is booked for ${formatDateTime(job.scheduledAt)}.`
          : `${quote.number} accepted.`;
      }),
    onDecline: () =>
      act(async () => {
        if (
          !(await confirm(`Mark ${selected.number} as declined?`, {
            confirmLabel: 'Mark declined',
          }))
        )
          return '';
        const { quote } = await declineQuote(selected.id);
        replace(quote);
        return `${quote.number} is marked as declined.`;
      }),
    onDelete: () =>
      act(async () => {
        if (
          !(await confirm(`Delete ${selected.number}? This can’t be undone.`, {
            confirmLabel: 'Delete quote',
            danger: true,
          }))
        )
          return '';
        await deleteQuote(selected.id);
        removed();
        return `Deleted ${selected.number}.`;
      }),
  };
}

/**
 * Records that a lead accepted a quote. The caller then opens ScheduleJobForm straight away:
 * booking the visit is the next step, so it shouldn't need a second click to find.
 */
export async function acceptLeadQuote(quote: Quote, replace: (quote: Quote) => void) {
  const { quote: accepted } = await acceptQuote(quote.id);
  replace(accepted);
  return accepted;
}
