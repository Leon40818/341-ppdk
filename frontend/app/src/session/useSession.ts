import { useCallback, useRef, useState } from 'react';
import { api, ApiError } from '../api/client';
import { ApiResponseError } from '../api/errors';
import type { Session } from '../api/types';
import { readLocal, saveLocal } from '../storage/database';

function isConnectivityFailure(error: unknown) {
  if (error instanceof ApiError) return error.status >= 500;
  if (error instanceof ApiResponseError) return false;
  if (error instanceof Error && /transport|controller/i.test(error.message)) return false;
  return true;
}

export function useSession() {
  const [session, setSession] = useState<Session>();
  const [error, setError] = useState('');
  const generation = useRef(0);
  const writes = useRef(Promise.resolve());
  const applySession = useCallback(async (current: Session) => {
    const currentGeneration = ++generation.current;
    if (current.mode === 'KIOSK') {
      writes.current = writes.current
        .catch(() => undefined)
        .then(() => saveLocal('offline-session', current));
      await writes.current;
      if (currentGeneration === generation.current) setSession(current);
      return;
    }
    if (currentGeneration === generation.current) setSession(current);
    writes.current = writes.current
      .catch(() => undefined)
      .then(() => saveLocal('offline-session', null))
      .catch((err) => {
        console.warn('Could not clear cached offline session:', err);
      });
  }, []);
  const refresh = useCallback(async () => {
    const currentGeneration = generation.current;
    setError('');
    try {
      const current = await api.session();
      if (currentGeneration !== generation.current) return;
      await applySession(current);
      return current;
    } catch (e) {
      if (!navigator.onLine || isConnectivityFailure(e)) {
        try {
          const offline = await readLocal<Session>('offline-session');
          if (currentGeneration !== generation.current) return;
          if (offline?.mode === 'KIOSK' && Date.parse(offline.expiresAt) > Date.now()) {
            setSession(offline);
            return offline;
          }
        } catch {
          if (!navigator.onLine) {
            setError(
              'Saved learning cannot be read. Keep this browser data and ask an adult to retry.',
            );
            return;
          }
        }
      }
      setError(e instanceof Error ? e.message : 'Unable to check the session.');
    }
  }, [applySession]);
  return { session, error, applySession, refresh };
}
