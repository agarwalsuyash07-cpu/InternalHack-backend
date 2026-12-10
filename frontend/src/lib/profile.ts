import AsyncStorage from '@react-native-async-storage/async-storage';

import { supabase } from '@/lib/supabase';

export const GENDERS = [
  { value: 'female', label: 'Female' },
  { value: 'male', label: 'Male' },
  { value: 'other', label: 'Other' },
  { value: 'undisclosed', label: 'Prefer not to say' },
];
export const genderLabel = (value: string) => GENDERS.find((g) => g.value === value)?.label ?? '';

const askedKey = (userId: string) => `profile-asked:${userId}`;
export const markProfileAsked = (userId: string) => AsyncStorage.setItem(askedKey(userId), '1');

/** True once per person: right after their first sign-in, while the profile is still empty. */
export async function shouldAskProfile(userId: string): Promise<boolean> {
  if (await AsyncStorage.getItem(askedKey(userId))) return false;
  const { data } = await supabase.from('profiles').select('gender, phone, upi_id').eq('id', userId).single();
  return data !== null && data.gender === 'undisclosed' && !data.phone && !data.upi_id;
}
