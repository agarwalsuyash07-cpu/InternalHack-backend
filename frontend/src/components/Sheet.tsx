import { type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { SlideInDown } from 'react-native-reanimated';
import { initialWindowMetrics, useSafeAreaInsets } from 'react-native-safe-area-context';

import { RoundButton } from '@/components/RoundButton';
import { colors, text } from '@/theme';

/** Bottom sheet with a title: dimmed screen behind, closes on a tap outside or the Android back button. */
export function Sheet({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  // On Android the live inset can include the open keyboard, which KeyboardAvoidingView already makes room for.
  const bottom = Math.min(insets.bottom, initialWindowMetrics?.insets.bottom ?? insets.bottom);
  return (
    <Modal visible={open} transparent statusBarTranslucent navigationBarTranslucent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior="padding" style={styles.fill}>
        <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={onClose} />
        <Animated.View entering={SlideInDown.duration(250)} style={[styles.sheet, { paddingBottom: bottom + 20 }]}>
          <View style={styles.top}>
            <Text accessibilityRole="header" style={styles.title}>
              {title}
            </Text>
            <RoundButton icon="close" label="Close" onPress={onClose} />
          </View>
          {children}
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'flex-end', backgroundColor: '#16130e59' },
  sheet: { maxHeight: '85%', paddingHorizontal: 18, paddingTop: 14, borderTopLeftRadius: 20, borderTopRightRadius: 20, backgroundColor: colors.white },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 12 },
  title: { ...text.heading, flex: 1 },
});
