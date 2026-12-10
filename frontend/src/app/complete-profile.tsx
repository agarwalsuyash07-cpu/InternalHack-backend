import { Redirect, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { GenderSheet } from '@/components/GenderSheet';
import { Icon } from '@/components/Icon';
import { useSession } from '@/lib/auth';
import { genderLabel, markProfileAsked, shouldAskProfile } from '@/lib/profile';
import { normalizePhone, validUpi } from '@/lib/profile-rules';
import { supabase } from '@/lib/supabase';
import { colors, fonts } from '@/theme';

/** Every sign-in lands here; it only shows itself once, for a profile that is still empty. */
export default function CompleteProfile() {
  const userId = useSession()?.user.id;
  const [ask, setAsk] = useState<boolean>();

  useEffect(() => {
    if (userId) shouldAskProfile(userId).then(setAsk, () => setAsk(false));
  }, [userId]);

  if (!userId) return <Redirect href="/" />;
  if (ask === undefined) return <View style={styles.screen} />;
  return ask ? <ProfileForm userId={userId} /> : <Redirect href="/home" />;
}

function ProfileForm({ userId }: { userId: string }) {
  const [gender, setGender] = useState('');
  const [phone, setPhone] = useState('');
  const [upi, setUpi] = useState('');
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function finish() {
    await markProfileAsked(userId);
    router.replace('/home');
  }

  async function save() {
    const cleanPhone = normalizePhone(phone);
    const cleanUpi = upi.trim();
    if (phone.trim() && !cleanPhone) return setError('Enter a 10-digit Indian mobile number.');
    if (cleanUpi && !validUpi(cleanUpi)) return setError('A UPI ID looks like name@bank.');
    setError('');
    setBusy(true);
    const { error: failed } = await supabase
      .from('profiles')
      .update({ gender: gender || 'undisclosed', phone: cleanPhone, upi_id: cleanUpi || null })
      .eq('id', userId);
    setBusy(false);
    if (failed) return setError('Could not save. Check your internet and try again.');
    await finish();
  }

  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView behavior="padding" style={styles.fill}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text accessibilityRole="header" style={styles.title}>
            Complete your profile
          </Text>
          <Text style={styles.subtitle}>Only riders on your trip see your phone and UPI ID.</Text>

          <View style={styles.card}>
            <Pressable accessibilityRole="button" style={styles.row} onPress={() => setChoosing(true)}>
              <Text style={styles.label}>Gender</Text>
              <Text style={[styles.value, !gender && styles.placeholder]}>{genderLabel(gender) || 'Select'}</Text>
              <Icon name="chevronDown" size={14} color={colors.stone} />
            </Pressable>
            <View style={styles.line} />
            <View style={styles.row}>
              <Text style={styles.label}>Phone Number</Text>
              <TextInput
                accessibilityLabel="Phone Number"
                style={[styles.value, styles.input]}
                value={phone}
                onChangeText={setPhone}
                placeholder="98765 43210"
                placeholderTextColor={colors.placeholder}
                keyboardType="phone-pad"
                autoComplete="tel"
                textContentType="telephoneNumber"
                maxLength={18}
              />
            </View>
            <View style={styles.line} />
            <View style={styles.row}>
              <Text style={styles.label}>UPI ID</Text>
              <TextInput
                accessibilityLabel="UPI ID"
                style={[styles.value, styles.input]}
                value={upi}
                onChangeText={setUpi}
                placeholder="name@bank"
                placeholderTextColor={colors.placeholder}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={60}
              />
            </View>
          </View>

          <Text accessibilityLiveRegion="polite" style={styles.error}>
            {error}
          </Text>
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={save}
            style={({ pressed }) => [styles.save, (pressed || busy) && styles.dim]}>
            <Text style={styles.saveText}>{busy ? 'Saving…' : 'Save'}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" disabled={busy} onPress={finish} style={styles.skip}>
            <Text style={styles.skipText}>Skip for now</Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>

      <GenderSheet open={choosing} value={gender} onClose={() => setChoosing(false)} onPick={setGender} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.white },
  fill: { flex: 1 },
  content: { paddingHorizontal: 16, paddingTop: 36, paddingBottom: 24 },
  title: { fontFamily: fonts.heading, fontSize: 20, color: '#000000' },
  subtitle: { marginTop: 4, fontFamily: fonts.medium, fontSize: 12, lineHeight: 17, color: colors.muted },
  card: {
    marginTop: 24,
    paddingHorizontal: 9,
    borderRadius: 14,
    backgroundColor: colors.white,
    boxShadow: '0px 2px 8px #00000040',
  },
  row: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 8 },
  line: { height: 1, backgroundColor: colors.line },
  label: { fontFamily: fonts.body, fontSize: 14, color: colors.stoneDark },
  value: { flex: 1, textAlign: 'right', fontFamily: fonts.body, fontSize: 14, color: colors.stoneDark },
  input: { height: 52, padding: 0 },
  placeholder: { color: colors.placeholder },
  error: { minHeight: 18, marginTop: 14, fontFamily: fonts.medium, fontSize: 12, lineHeight: 18, color: colors.red },
  save: {
    height: 56,
    marginTop: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    backgroundColor: colors.yellow,
  },
  dim: { opacity: 0.7 },
  saveText: { fontFamily: fonts.bold, fontSize: 18, color: '#000000' },
  skip: { height: 48, marginTop: 6, alignItems: 'center', justifyContent: 'center' },
  skipText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.brown },
});
