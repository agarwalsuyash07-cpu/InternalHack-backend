import { supabase } from '@/lib/supabase';

export class WorkerError extends Error {
  status: number;
  constructor(path: string, status: number) {
    super(`${path} ${status}`);
    this.status = status;
  }
}

/** POST to the worker as the signed-in user. Throws when it can't be reached, and WorkerError when it says no. */
export async function callWorker<T>(path: string, body: object): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const res = await fetch(process.env.EXPO_PUBLIC_WORKER_URL + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new WorkerError(path, res.status);
  return res.json();
}
