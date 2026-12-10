import { createElement } from 'react';

import { isoDate } from '@/lib/journey';

type Props = { mode: 'date' | 'time' | null; value: Date; inline?: boolean; onChange: (when: Date) => void; onClose: () => void };

/** Only for the browser preview: the phones' pickers don't exist there. */
export function WhenPicker({ mode, value, onChange, onClose }: Props) {
  if (!mode) return null;
  return createElement('input', {
    type: mode,
    'aria-label': `Pick a ${mode}`,
    defaultValue: mode === 'date' ? isoDate(value) : value.toTimeString().slice(0, 5),
    onChange: (e: { target: { value: string } }) => {
      if (!e.target.value) return;
      const picked = new Date(mode === 'date' ? `${e.target.value}T${value.toTimeString().slice(0, 5)}` : `${isoDate(value)}T${e.target.value}`);
      onClose();
      onChange(picked);
    },
  });
}
