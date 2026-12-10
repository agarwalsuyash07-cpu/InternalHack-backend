import { useEffect, useState } from 'react';

import type { Stop } from '@/lib/journey';
import { supabase } from '@/lib/supabase';

export type Place = { id: string; label: string; kind: string; cluster_key: string; lat: number; lng: number };
let loaded: Place[] = [];

/** Every place the backend knows, fetched once. */
export async function loadPlaces(): Promise<Place[]> {
  if (loaded.length) return loaded;
  const { data, error } = await supabase.from('places').select('id, label, kind, cluster_key, lat, lng').order('label');
  if (error) throw new Error(error.message);
  return (loaded = data);
}

export const placeOf = (places: Place[], stop: Stop) => places.find((p) => p.cluster_key === stop.cluster);

/** The same list for rendering: empty until it arrives, and tried again when `retry` changes. */
export function usePlaces(retry?: unknown): Place[] {
  const [places, setPlaces] = useState(loaded);
  useEffect(() => {
    let live = true;
    loadPlaces().then(
      (all) => live && setPlaces(all),
      (e) => console.warn('No places:', e.message),
    );
    return () => {
      live = false;
    };
  }, [retry]);
  return places;
}
