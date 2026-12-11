import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { card, text } from '@/theme';

/** What a screen says when there is nothing to list: empty, failed or not allowed. Buttons go in `children`. */
export function Note({ title, text: body, children }: { title: string; text: string; children?: ReactNode }) {
  return (
    <View style={styles.card}>
      <View>
        <Text style={text.heading}>{title}</Text>
        <Text style={styles.body}>{body}</Text>
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { ...card, gap: 10 },
  body: { ...text.body, marginTop: 4, marginBottom: 4 },
});
