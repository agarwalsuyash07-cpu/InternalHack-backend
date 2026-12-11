import { Redirect, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/Button';
import { Field, fieldText } from '@/components/Field';
import { GenderSheet } from '@/components/GenderSheet';
import { useSession } from '@/lib/auth';
import { genderLabel, markProfileAsked, shouldAskProfile } from '@/lib/profile';
import { normalizePhone, validUpi } from '@/lib/profile-rules';
import { supabase } from '@/lib/supabase';
import { card, colors, text } from '@/theme';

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
          <View>
            <Text accessibilityRole="header" style={text.title}>
              Complete your profile
            </Text>
            <Text style={text.body}>Only riders on your trip see your phone and UPI ID.</Text>
          </View>

          <View style={styles.card}>
            <Field icon="person" chevron label="Gender" value={genderLabel(gender) || 'Select'} empty={!gender} onPress={() => setChoosing(true)} />
            <Field icon="phone" label="Phone number">
              <TextInput
                accessibilityLabel="Phone number"
                style={fieldText.input}
                value={phone}
                onChangeText={setPhone}
                placeholder="98765 43210"
                placeholderTextColor={colors.muted}
                keyboardType="phone-pad"
                autoComplete="tel"
                textContentType="telephoneNumber"
                maxLength={18}
              />
            </Field>
            <Field icon="wallet" label="UPI ID">
              <TextInput
                accessibilityLabel="UPI ID"
                style={fieldText.input}
                value={upi}
                onChangeText={setUpi}
                placeholder="name@bank"
                placeholderTextColor={colors.muted}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={60}
              />
            </Field>
          </View>

          {error !== '' && (
            <Text accessibilityLiveRegion="polite" style={text.error}>
              {error}
            </Text>
          )}
          <Button label="Save" busy={busy} onPress={save} />
          <Button label="Skip for now" look="plain" disabled={busy} onPress={finish} />
        </ScrollView>
      </KeyboardAvoidingView>

      <GenderSheet open={choosing} value={gender} onClose={() => setChoosing(false)} onPick={setGender} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  fill: { flex: 1 },
  content: { gap: 10, paddingHorizontal: 18, paddingTop: 24, paddingBottom: 18 },
  card: { ...card, gap: 10, marginTop: 8 },
});
