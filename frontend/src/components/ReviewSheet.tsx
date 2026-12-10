import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { Sheet } from '@/components/Sheet';
import { supabase } from '@/lib/supabase';
import { type MemberRow, rpcError, shortTime } from '@/lib/trips';
import { fonts } from '@/theme';

export type JoinRequest = { member: MemberRow; name: string; trip: string };
type Props = { open: boolean; requests: JoinRequest[]; onClose: () => void; onAnswered: () => Promise<void> };

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
function details({ seats, bags, travel_type, travel_no, scheduled_time }: MemberRow): string {
  const ticket = travel_type !== 'none' && `${travel_type === 'train' ? 'Train' : 'Flight'} ${travel_no}, ${shortTime(new Date(scheduled_time!))}`;
  return [count(seats, 'seat'), count(bags, 'bag'), ticket].filter(Boolean).join(' · ');
}

export function ReviewSheet({ open, requests, onClose, onAnswered }: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');

  async function answer(memberId: string, approve: boolean) {
    setBusy(memberId + approve);
    const { error: failed } = await supabase.rpc('respond_join', { p_member_id: memberId, p_approve: approve });
    setError(failed ? rpcError(failed) : '');
    await onAnswered();
    setBusy(null);
  }

  return (
    <Sheet open={open} onClose={onClose}>
      <Text accessibilityRole="header" style={styles.title}>
        Pending Requests
      </Text>
      {error !== '' && (
        <Text accessibilityLiveRegion="polite" style={styles.error}>
          {error}
        </Text>
      )}
      <ScrollView style={styles.list}>
        {requests.map(({ member, name, trip }) => (
          <View key={member.id} style={styles.request}>
            <View style={styles.person}>
              <Avatar name={name} size={44} color="#64748b" />
              <View style={styles.grow}>
                <Text style={styles.name}>{name}</Text>
                <Text style={styles.small}>{trip}</Text>
                <Text style={styles.small}>{details(member)}</Text>
              </View>
            </View>
            <View style={styles.buttons}>
              <Button label="Decline" look="plain" disabled={busy !== null} busy={busy === `${member.id}false`} style={styles.button} onPress={() => answer(member.id, false)} />
              <Button label="Approve" disabled={busy !== null} busy={busy === `${member.id}true`} style={styles.button} onPress={() => answer(member.id, true)} />
            </View>
          </View>
        ))}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1 },
  title: { fontFamily: fonts.interBold, fontSize: 18, lineHeight: 22, color: '#0b0d12' },
  error: { marginTop: 8, fontFamily: fonts.inter, fontSize: 13, lineHeight: 18, color: '#a8382b' },
  list: { flexGrow: 0 },
  request: { paddingVertical: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: '#e4e4e7' },
  person: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { fontFamily: fonts.interBold, fontSize: 14, lineHeight: 18, color: '#0b0d12' },
  small: { fontFamily: fonts.inter, fontSize: 12, lineHeight: 17, color: '#64748b' },
  buttons: { flexDirection: 'row', gap: 10, marginTop: 12 },
  button: { flex: 1, minHeight: 44, borderRadius: 12 },
});
