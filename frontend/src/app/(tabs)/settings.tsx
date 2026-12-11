import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { Button } from '@/components/Button';
import { Field, fieldText } from '@/components/Field';
import { GenderSheet } from '@/components/GenderSheet';
import { Icon, type IconName } from '@/components/Icon';
import { ScreenHeader } from '@/components/ScreenHeader';
import { Sheet } from '@/components/Sheet';
import { useSession } from '@/lib/auth';
import { genderLabel } from '@/lib/profile';
import { formatPhone, normalizePhone, validUpi } from '@/lib/profile-rules';
import { supabase } from '@/lib/supabase';
import { card, colors, fonts, text } from '@/theme';
import type { Database } from '../../../../types/database';

type Profile = Database['public']['Tables']['profiles']['Row'];
type Changes = Partial<Pick<Profile, 'gender' | 'phone' | 'upi_id' | 'gender_pref' | 'hide_profile' | 'push_trips' | 'push_delays'>>;

const OFFLINE = 'Could not save. Check your internet and try again.';

export default function Settings() {
  const userId = useSession()?.user.id;
  const [profile, setProfile] = useState<Profile>();
  const [error, setError] = useState('');
  const [choosingGender, setChoosingGender] = useState(false);
  const [editing, setEditing] = useState<'phone' | 'upi_id' | null>(null);

  const load = useCallback(() => {
    if (!userId) return;
    supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .single()
      .then(({ data }) => {
        if (data) setProfile(data);
        setError(data ? '' : 'Could not load your profile. Check your internet and try again.');
      });
  }, [userId]);
  useFocusEffect(load);

  /** Shows the change at once and takes it back if saving fails. Returns the problem, if any. */
  async function save(changes: Changes): Promise<string> {
    if (!profile) return OFFLINE;
    const before = Object.fromEntries(Object.keys(changes).map((k) => [k, profile[k as keyof Changes]]));
    setError('');
    setProfile((p) => p && { ...p, ...changes });
    const { error: failed } = await supabase.from('profiles').update(changes).eq('id', profile.id);
    if (!failed) return '';
    setProfile((p) => p && { ...p, ...before });
    setError(OFFLINE);
    return OFFLINE;
  }

  const hasGender = profile && profile.gender !== 'undisclosed';

  return (
    <View style={styles.screen}>
      <ScreenHeader title="Settings" subtitle="Your account and preferences" />

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {error !== '' && (
          <Pressable accessibilityRole="button" onPress={load}>
            <Text accessibilityLiveRegion="polite" style={text.error}>
              {error} {!profile && <Text style={styles.retry}>Try again</Text>}
            </Text>
          </Pressable>
        )}

        <View style={styles.card}>
          <View style={styles.person}>
            <Image source={profile?.avatar_url ? { uri: profile.avatar_url } : require('@assets/images/person.png')} style={styles.avatar} />
            <View style={styles.grow}>
              <Text numberOfLines={1} style={text.heading}>
                {profile?.full_name ?? ' '}
              </Text>
              <Text numberOfLines={1} style={text.body}>
                {profile?.email ?? ' '}
              </Text>
            </View>
          </View>
          <View style={styles.locked}>
            <Icon name="lock" size={14} color={colors.muted} />
            <Text style={[text.body, styles.grow]}>Name and email come from Google</Text>
          </View>
          <Row label="Gender" value={profile && genderLabel(profile.gender)} icon="chevron" onPress={() => setChoosingGender(true)} />
          <Row label="Phone number" value={profile && (profile.phone ? formatPhone(profile.phone) : 'Add')} icon="pencil" onPress={() => setEditing('phone')} />
          <Row
            label="UPI ID"
            value={profile && (profile.upi_id ?? 'Add')}
            icon="pencil"
            verified={!!profile?.upi_id && validUpi(profile.upi_id)}
            onPress={() => setEditing('upi_id')}
          />
        </View>

        <View style={styles.card}>
          <Text accessibilityRole="header" style={styles.heading}>
            Matching and privacy
          </Text>
          <Switch
            title="Same-gender matching"
            text={`Show same-gender co-riders first${hasGender ? ` (${genderLabel(profile.gender)})` : ''}`}
            on={profile?.gender_pref === 'same'}
            onChange={(on) => (on && !hasGender ? setError('Choose your gender first.') : save({ gender_pref: on ? 'same' : 'any' }))}
          />
          <Switch
            line
            title="Hide profile in search"
            text="Only people on your trip see your phone and UPI ID"
            on={profile?.hide_profile === true}
            onChange={(on) => save({ hide_profile: on })}
          />
        </View>

        <View style={styles.card}>
          <Text accessibilityRole="header" style={styles.heading}>
            Notifications
          </Text>
          <Switch
            title="Trips"
            text="Join requests, approvals and messages"
            on={profile?.push_trips === true}
            onChange={(on) => save({ push_trips: on })}
          />
          <Switch
            line
            title="Delays and settling up"
            text="Late trains and flights, and who owes what"
            on={profile?.push_delays === true}
            onChange={(on) => save({ push_delays: on })}
          />
        </View>

        <Button label="Log out" look="plain" icon="logout" iconFirst onPress={() => supabase.auth.signOut({ scope: 'local' })} />
      </ScrollView>

      <GenderSheet
        open={choosingGender}
        value={profile?.gender ?? ''}
        onClose={() => setChoosingGender(false)}
        // Same-gender matching needs a gender.
        onPick={(gender) => save(gender === 'undisclosed' ? { gender, gender_pref: 'any' } : { gender })}
      />
      <Sheet title={editing === 'phone' ? 'Phone number' : 'UPI ID'} open={editing !== null} onClose={() => setEditing(null)}>
        {editing && profile && <EditField field={editing} saved={profile[editing] ?? ''} save={save} onClose={() => setEditing(null)} />}
      </Sheet>
    </View>
  );
}

type RowProps = { label: string; value?: string; icon: IconName; verified?: boolean; onPress: () => void };

function Row({ label, value, icon, verified, onPress }: RowProps) {
  return (
    <Pressable accessibilityRole="button" accessibilityHint="Opens the editor" disabled={value === undefined} style={({ pressed }) => [styles.row, styles.line, pressed && styles.pressed]} onPress={onPress}>
      <Text style={text.strong}>{label}</Text>
      <Text numberOfLines={1} style={styles.value}>
        {value}
      </Text>
      {verified && <Icon name="verified" size={17} color={colors.green} />}
      <Icon name={icon} size={16} color={colors.muted} />
    </Pressable>
  );
}

type SwitchProps = { title: string; text: string; on: boolean; line?: boolean; onChange: (on: boolean) => void };

function Switch({ title, text: about, on, line, onChange }: SwitchProps) {
  return (
    <Pressable accessibilityRole="switch" accessibilityState={{ checked: on }} accessibilityLabel={title} accessibilityHint={about} style={[styles.row, line && styles.line]} onPress={() => onChange(!on)}>
      <View style={styles.grow}>
        <Text style={text.strong}>{title}</Text>
        <Text style={text.body}>{about}</Text>
      </View>
      <Animated.View style={[styles.track, on && styles.trackOn]}>
        <Animated.View style={[styles.knob, on && styles.knobOn]} />
      </Animated.View>
    </Pressable>
  );
}

type EditProps = { field: 'phone' | 'upi_id'; saved: string; save: (changes: Changes) => Promise<string>; onClose: () => void };

function EditField({ field, saved, save, onClose }: EditProps) {
  const isPhone = field === 'phone';
  const [typed, setTyped] = useState(isPhone ? formatPhone(saved) : saved);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    const text = typed.trim();
    const clean = !text ? null : isPhone ? normalizePhone(text) : validUpi(text) ? text : null;
    if (text && !clean) return setError(isPhone ? 'Enter a 10-digit Indian mobile number.' : 'A UPI ID looks like name@bank.');
    setBusy(true);
    const problem = await save({ [field]: clean });
    setBusy(false);
    if (problem) setError(problem);
    else onClose();
  }

  return (
    <View style={styles.edit}>
      <Field icon={isPhone ? 'phone' : 'wallet'}>
        <TextInput
          autoFocus
          accessibilityLabel={isPhone ? 'Phone number' : 'UPI ID'}
          style={fieldText.input}
          value={typed}
          onChangeText={setTyped}
          onSubmitEditing={submit}
          placeholder={isPhone ? '98765 43210' : 'name@bank'}
          placeholderTextColor={colors.muted}
          keyboardType={isPhone ? 'phone-pad' : 'email-address'}
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={60}
        />
      </Field>
      {error !== '' && (
        <Text accessibilityLiveRegion="polite" style={text.error}>
          {error}
        </Text>
      )}
      <Button label="Save" busy={busy} onPress={submit} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  grow: { flex: 1 },
  content: { gap: 10, paddingHorizontal: 18, paddingBottom: 18 },
  retry: { fontFamily: fonts.bold, textDecorationLine: 'underline' },

  card: { ...card, paddingBottom: 4 },
  heading: { ...text.heading, marginBottom: 4 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: 48, height: 48, borderRadius: 24 },
  locked: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10, marginBottom: 12 },

  row: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10 },
  line: { borderTopWidth: 1, borderColor: colors.divider },
  pressed: { opacity: 0.6 },
  value: { flex: 1, textAlign: 'right', fontFamily: fonts.medium, fontSize: 14, lineHeight: 20, color: colors.slate },

  track: { width: 48, height: 28, padding: 3, borderRadius: 14, backgroundColor: colors.off, transitionProperty: 'backgroundColor', transitionDuration: 150 },
  trackOn: { backgroundColor: colors.orange },
  knob: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.white, transitionProperty: 'transform', transitionDuration: 150 },
  knobOn: { transform: [{ translateX: 20 }] },

  edit: { gap: 10 },
});
