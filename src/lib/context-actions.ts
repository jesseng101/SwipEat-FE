import { useOutletContext } from 'react-router-dom';

/** Keep mutations on child pages connected to the boundary's session/terminal owner. */
export function useContextActions() {
  return useOutletContext<{
    refresh: () => Promise<void>;
    reportError: (code: string) => void;
  }>();
}
