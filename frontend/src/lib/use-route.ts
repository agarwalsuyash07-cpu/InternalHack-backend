import { useEffect, useState } from 'react';

import { type Ends, isoDate } from '@/lib/journey';
import { type Place, placeOf, usePlaces } from '@/lib/places';
import { decodePolyline, type Point } from '@/lib/route';
import { callWorker } from '@/lib/worker';

type Route = { road: Point[] | null; seconds: number };
const known = new Map<string, Route>();

/** The places at both ends, and the road and driving time between them once the worker has answered. */
export function useRoute(ends: Ends, when: Date): { from?: Place; to?: Place; route?: Route } {
  const places = usePlaces(ends);
  const from = placeOf(places, ends.from);
  const to = placeOf(places, ends.to);
  const key = `${from?.id}>${to?.id}`;
  const [answer, setAnswer] = useState<{ key: string; route: Route }>();

  useEffect(() => {
    if (!from || !to || known.has(key)) return;
    callWorker<{ polyline: string | null; duration_s: number }>('/estimate', {
      origin: { place_id: from.id },
      destination: { place_id: to.id },
      date: isoDate(when),
      time: when.toISOString(),
      direction: from.cluster_key === 'VIT' ? 'to_hub' : 'from_hub',
    }).then(
      ({ polyline, duration_s }) => {
        const route = { road: polyline ? decodePolyline(polyline) : null, seconds: duration_s };
        if (polyline) known.set(key, route); // a rough guess is asked again next time
        setAnswer({ key, route });
      },
      (e) => console.warn('No route:', e.message),
    );
    // shortcut: one answer per route while the app is open; ask per hour if traffic should show in the times.
  }, [key]);

  return { from, to, route: known.get(key) ?? (answer?.key === key ? answer.route : undefined) };
}
