import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { Sheet } from '@/components/Sheet';
import { supabase } from '@/lib/supabase';
import { type MemberRow, rpcError, shortTime } from '@/lib/trips';
import { colors, text } from '@/theme';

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
    <Sheet title="Pending requests" open={open} onClose={onClose}>
      {error !== '' && (
        <Text accessibilityLiveRegion="polite" style={text.error}>
          {error}
        </Text>
      )}
      <ScrollView style={styles.list}>
        {requests.map(({ member, name, trip }, i) => (
          <View key={member.id} style={[styles.request, i > 0 && styles.line]}>
            <View style={styles.person}>
              <Avatar name={name} />
              <View style={styles.grow}>
                <Text style={text.strong}>{name}</Text>
                <Text style={text.body}>{trip}</Text>
                <Text style={text.body}>{details(member)}</Text>
              </View>
            </View>
            <View style={styles.buttons}>
              <Button label="Decline" look="plain" disabled={busy !== null} busy={busy === `${member.id}false`} style={styles.grow} onPress={() => answer(member.id, false)} />
              <Button label="Approve" disabled={busy !== null} busy={busy === `${member.id}true`} style={styles.grow} onPress={() => answer(member.id, true)} />
            </View>
          </View>
        ))}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1 },
  list: { flexGrow: 0 },
  request: { paddingVertical: 14 },
  line: { borderTopWidth: 1, borderColor: colors.divider },
  person: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  buttons: { flexDirection: 'row', gap: 10, marginTop: 12 },
});
