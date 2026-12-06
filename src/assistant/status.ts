// Whether the assistant can work right now, shared by the panel and the editor plugins. The
// provider sets it from each request's outcome; the panel sets `off` for a book.
import { create } from 'zustand';
import type { UnavailableReason } from './types';

export type AssistantStatus =
  | 'ok'
  | 'no-key'
  | 'locked'
  | 'off'
  | 'offline'
  | 'overloaded'
  | 'bad-key'
  | 'rate-limit';

/** The assistant panel's idle text for each status, exactly. */
export const STATUS_TEXT: Record<Exclude<AssistantStatus, 'ok'>, string> = {
  'no-key': 'Add your Claude API key in Settings to switch the assistant on.',
  locked: 'Unlock your Claude API key to switch the assistant on.',
  offline: 'You are offline. The assistant will be back when you are.',
  off: 'The assistant is off for this book.',
  overloaded: 'Claude could not be reached. Trying again shortly.',
  'bad-key': 'Your API key was not accepted. Check it in Settings.',
  'rate-limit': 'You have reached your Claude usage limit for now.',
};

const useStore = create<{ status: AssistantStatus }>(() => ({ status: 'ok' }));

export function setAssistantStatus(status: AssistantStatus): void {
  if (useStore.getState().status !== status) useStore.setState({ status });
}

/**
 * What a request's outcome says about the assistant. Never replaces `off`, which the panel owns:
 * a request made while a book is off says nothing about that book.
 */
export function reportStatus(status: AssistantStatus): void {
  if (useStore.getState().status !== 'off') setAssistantStatus(status);
}

export function getAssistantStatus(): AssistantStatus {
  return useStore.getState().status;
}

/** Calls `listener` whenever the status changes. */
export function subscribeAssistantStatus(listener: (status: AssistantStatus) => void): () => void {
  return useStore.subscribe((now, before) => {
    if (now.status !== before.status) listener(now.status);
  });
}

/** The current status; re-renders when it changes. */
export function useAssistantStatus(): AssistantStatus {
  return useStore((s) => s.status);
}

/**
 * The status a failed request implies, or null when it says nothing about the assistant as a
 * whole (one refused or cut-short answer, an unexpected error).
 */
export function statusForReason(reason: UnavailableReason): AssistantStatus | null {
  switch (reason) {
    case 'no-key':
    case 'locked':
    case 'bad-key':
    case 'offline':
    case 'rate-limit':
    case 'overloaded':
      return reason;
    default:
      return null;
  }
}

export function resetAssistantStatusForTests(): void {
  useStore.setState({ status: 'ok' });
}
