import { SvgXml } from 'react-native-svg';

import { ICONS } from '@/components/icons';

/** `size` is the width; the height follows the icon's own shape. */
export function Icon({ name, size, color }: { name: keyof typeof ICONS; size: number; color?: string }) {
  const [, w, h] = ICONS[name].match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/)!;
  return <SvgXml xml={ICONS[name]} width={size} height={(size * Number(h)) / Number(w)} color={color} />;
}
