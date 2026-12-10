import { router, useFocusEffect } from 'expo-router';
import { type ReactNode, useCallback, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GenderSheet } from '@/components/GenderSheet';
import { Icon } from '@/components/Icon';
import { Sheet } from '@/components/Sheet';
import { useSession } from '@/lib/auth';
import { genderLabel } from '@/lib/profile';
import { formatPhone, normalizePhone, validUpi } from '@/lib/profile-rules';
import { supabase } from '@/lib/supabase';
import { colors, fonts } from '@/theme';
import type { Database } from '../../../../types/database';

type Profile = Database['public']['Tables']['profiles']['Row'];
type Changes = Partial<Pick<Profile, 'gender' | 'phone' | 'upi_id' | 'gender_pref' | 'hide_profile' | 'push_trips' | 'push_delays'>>;

const OFFLINE = 'Could not save. Check your internet and try again.';

export default function Settings() {
  const { top } = useSafeAreaInsets();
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
      <View style={[styles.header, { paddingTop: Math.max(top + 4, 36) }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back to Home" hitSlop={10} style={styles.back} onPress={() => router.navigate('/home')}>
          <View style={{ transform: [{ rotate: '90deg' }] }}>
            <Icon name="arrowDown" size={25.5} color="#000000" />
          </View>
        </Pressable>
        <View style={styles.grow}>
          <Text accessibilityRole="header" style={styles.title}>
            Settings
          </Text>
          <Text style={styles.subtitle}>Manage your VIT Account and preferences</Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {error !== '' && (
          <Pressable accessibilityRole="button" onPress={load}>
            <Text accessibilityLiveRegion="polite" style={styles.error}>
              {error} {!profile && <Text style={styles.retry}>Try again</Text>}
            </Text>
          </Pressable>
        )}

        <Text style={styles.section}>PROFILE (GOOGLE VERIFIED)</Text>
        <View style={[styles.card, styles.profileCard]}>
          <View style={styles.person}>
            <Image source={profile?.avatar_url ? { uri: profile.avatar_url } : require('@assets/images/person.png')} style={styles.avatar} />
            <View style={styles.grow}>
              <View style={styles.inline}>
                <Text numberOfLines={1} style={styles.name}>
                  {profile?.full_name?.toUpperCase() ?? ' '}
                </Text>
                <View style={[styles.badge, styles.inline, { gap: 4 }]}>
                  <Icon name="lock" size={10} color="#3d3935" />
                  <Text style={styles.badgeText}>google verified</Text>
                </View>
              </View>
              <View style={[styles.inline, { justifyContent: 'space-between' }]}>
                <Text numberOfLines={1} style={styles.email}>
                  {profile?.email ?? ' '}
                </Text>
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>Read only</Text>
                </View>
              </View>
            </View>
          </View>
          <View style={styles.line} />
          <Row label="Gender" value={profile && genderLabel(profile.gender)} onPress={() => setChoosingGender(true)}>
            <Icon name="chevronDown" size={14} color={colors.stone} />
          </Row>
          <View style={styles.line} />
          <Row label="Phone Number" value={profile && (profile.phone ? formatPhone(profile.phone) : 'Add')} onPress={() => setEditing('phone')}>
            <Icon name="pencil" size={12.4} color={colors.stone} />
          </Row>
          <View style={styles.line} />
          <Row label="UPI ID" value={profile && (profile.upi_id ?? 'Add')} onPress={() => setEditing('upi_id')}>
            <Icon name="pencil" size={12.4} color={colors.stone} />
            {profile?.upi_id && validUpi(profile.upi_id) && <Icon name="verified" size={16} color={colors.stone} />}
          </Row>
        </View>

        <Text style={styles.section}>MATCHING & PRIVACY</Text>
        <View style={styles.card}>
          <Switch
            title="Same-Gender Matching"
            text={`Prioritize same-gender co riders${hasGender ? ` (${genderLabel(profile.gender)})` : ''}`}
            on={profile?.gender_pref === 'same'}
            onChange={(on) => (on && !hasGender ? setError('Choose your gender first.') : save({ gender_pref: on ? 'same' : 'any' }))}
          />
          <View style={styles.line} />
          <Switch
            title="Hide Profile on Public Search"
            text="Only approved trip partners can view phone/UPI"
            on={profile?.hide_profile === true}
            onChange={(on) => save({ hide_profile: on })}
          />
        </View>

        <Text style={styles.section}>NOTIFICATIONS</Text>
        <View style={styles.card}>
          <Switch
            title="Push Notifications"
            text="Join requests, approvals and messages"
            on={profile?.push_trips === true}
            onChange={(on) => save({ push_trips: on })}
          />
          <View style={styles.line} />
          <Switch
            title="Delay and Settle up alerts"
            text="Train/flight delays and cost-split notifications"
            on={profile?.push_delays === true}
            onChange={(on) => save({ push_delays: on })}
          />
        </View>

        <Text style={styles.section}>ACCOUNT</Text>
        <View style={styles.card}>
          <Pressable accessibilityRole="button" style={styles.account} onPress={() => supabase.auth.signOut({ scope: 'local' })}>
            <Icon name="logout" size={20} color="#9e7347" />
            <Text style={[styles.accountText, styles.grow]}>Log out</Text>
            <Icon name="chevronRight" size={14} color={colors.stone} />
          </Pressable>
        </View>
      </ScrollView>

      <GenderSheet
        open={choosingGender}
        value={profile?.gender ?? ''}
        onClose={() => setChoosingGender(false)}
        // Same-gender matching needs a gender.
        onPick={(gender) => save(gender === 'undisclosed' ? { gender, gender_pref: 'any' } : { gender })}
      />
      <Sheet open={editing !== null} onClose={() => setEditing(null)}>
        {editing && profile && <EditField field={editing} saved={profile[editing] ?? ''} save={save} onClose={() => setEditing(null)} />}
      </Sheet>
    </View>
  );
}

type RowProps = { label: string; value?: string; onPress: () => void; children: ReactNode };

function Row({ label, value, onPress, children }: RowProps) {
  return (
    <Pressable accessibilityRole="button" accessibilityHint="Opens the editor" disabled={value === undefined} style={styles.row} onPress={onPress}>
      <Text style={styles.rowText}>{label}</Text>
      <Text numberOfLines={1} style={[styles.rowText, styles.rowValue]}>
        {value}
      </Text>
      {children}
    </Pressable>
  );
}

type SwitchProps = { title: string; text: string; on: boolean; onChange: (on: boolean) => void };

function Switch({ title, text, on, onChange }: SwitchProps) {
  return (
    <Pressable accessibilityRole="switch" accessibilityState={{ checked: on }} accessibilityLabel={title} accessibilityHint={text} style={styles.switchRow} onPress={() => onChange(!on)}>
      <View style={styles.grow}>
        <Text style={styles.switchTitle}>{title}</Text>
        <Text style={styles.small}>{text}</Text>
      </View>
      <Animated.View style={[styles.track, on && { backgroundColor: '#e5b822' }]}>
        <Animated.View style={[styles.knob, on && { transform: [{ translateX: 20 }] }]} />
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
    <View>
      <Text style={styles.switchTitle}>{isPhone ? 'Phone Number' : 'UPI ID'}</Text>
      <TextInput
        autoFocus
        accessibilityLabel={isPhone ? 'Phone Number' : 'UPI ID'}
        style={styles.input}
        value={typed}
        onChangeText={setTyped}
        onSubmitEditing={submit}
        placeholder={isPhone ? '98765 43210' : 'name@bank'}
        placeholderTextColor={colors.placeholder}
        keyboardType={isPhone ? 'phone-pad' : 'email-address'}
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={60}
      />
      <Text accessibilityLiveRegion="polite" style={[styles.error, { minHeight: 18 }]}>
        {error}
      </Text>
      <Pressable accessibilityRole="button" disabled={busy} style={[styles.save, busy && { opacity: 0.7 }]} onPress={submit}>
        <Text style={styles.saveText}>{busy ? 'Saving…' : 'Save'}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.white },
  grow: { flex: 1 },
  inline: { flexDirection: 'row', alignItems: 'center' },

  header: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: colors.line },
  back: { width: 26.5, height: 26.5, borderWidth: 1, borderColor: '#000000' },
  title: { fontFamily: fonts.heading, fontSize: 14, lineHeight: 15, color: '#000000' },
  subtitle: { fontFamily: fonts.medium, fontSize: 12, lineHeight: 14, color: colors.muted },

  content: { paddingLeft: 13, paddingRight: 19, paddingBottom: 20 },
  section: { marginTop: 16, marginBottom: 12, fontFamily: fonts.heading, fontSize: 11.5, lineHeight: 14, color: '#5c5752' },
  card: {
    paddingHorizontal: 9,
    borderWidth: 1,
    borderColor: '#e8e3dc',
    borderRadius: 6,
    backgroundColor: colors.white,
    boxShadow: '0px 2px 8px #00000040',
  },
  profileCard: { borderWidth: 0, borderRadius: 14, paddingBottom: 6 },
  line: { height: 1, backgroundColor: colors.line },

  person: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingTop: 9, paddingBottom: 4 },
  avatar: { width: 30, height: 30, borderRadius: 15, marginLeft: -4 },
  name: { flexShrink: 1, marginRight: 11, fontFamily: fonts.name, fontSize: 16, lineHeight: 20, color: colors.stoneDark },
  email: { flexShrink: 1, marginRight: 8, fontFamily: fonts.body, fontSize: 12.5, lineHeight: 16, color: colors.stone },
  badge: { height: 18, paddingHorizontal: 4, justifyContent: 'center', borderRadius: 6, backgroundColor: '#f4f1ec' },
  badgeText: { fontFamily: fonts.body, fontSize: 10, color: colors.placeholder },

  row: { minHeight: 32, flexDirection: 'row', alignItems: 'center', gap: 6 },
  rowText: { fontFamily: fonts.body, fontSize: 14, color: colors.stoneDark },
  rowValue: { flex: 1, textAlign: 'right' },

  switchRow: { minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8 },
  switchTitle: { fontFamily: fonts.heading, fontSize: 14, lineHeight: 18, color: colors.stoneDark },
  small: { fontFamily: fonts.heading, fontSize: 11, lineHeight: 14, color: colors.stone },
  track: {
    width: 46,
    height: 28.9,
    padding: 2.2,
    borderRadius: 999,
    backgroundColor: colors.line,
    transitionProperty: 'backgroundColor',
    transitionDuration: 150,
  },
  knob: { width: 22, height: 24.5, borderRadius: 999, backgroundColor: colors.white, transitionProperty: 'transform', transitionDuration: 150 },

  account: { minHeight: 34, flexDirection: 'row', alignItems: 'center', gap: 4 },
  accountText: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 18, color: '#9e7347' },

  error: { marginTop: 10, fontFamily: fonts.medium, fontSize: 12, lineHeight: 18, color: colors.red },
  retry: { fontFamily: fonts.heading, textDecorationLine: 'underline' },
  input: {
    height: 48,
    marginTop: 10,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: '#dfdbd2',
    borderRadius: 12,
    fontFamily: fonts.body,
    fontSize: 16,
    color: colors.stoneDark,
  },
  save: { height: 48, marginTop: 4, alignItems: 'center', justifyContent: 'center', borderRadius: 999, backgroundColor: colors.yellow },
  saveText: { fontFamily: fonts.bold, fontSize: 16, color: '#000000' },
});
