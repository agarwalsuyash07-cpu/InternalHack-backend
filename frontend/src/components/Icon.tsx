import { SvgXml } from 'react-native-svg';

import { ICONS } from '@/components/icons';
import { colors } from '@/theme';

export type IconName = keyof typeof ICONS;

export function Icon({ name, size, color = colors.ink }: { name: IconName; size: number; color?: string }) {
  const xml = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
  return <SvgXml xml={xml} width={size} height={size} color={color} />;
}
