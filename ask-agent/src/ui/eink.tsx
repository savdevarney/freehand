import React from 'react';
import { Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

/** Shared look for e-ink: black on white, thick outlines, big targets, no animation. */

/**
 * Ask Agent's mark: the ✦ coloured in by hand , the same shape the plugin
 * draws on the page, so the screen and the page match. A picture, not the font's ✦.
 */
export function Mark(props: { size?: number }) {
  const size = props.size ?? 24;
  return <Image source={require('../../assets/mark.png')} style={{ width: size, height: size }} resizeMode="contain" />;
}

/** The mark inside a dotted lasso, white, for the black title bar ("I3"). */
export function TitleMark(props: { size?: number }) {
  const size = props.size ?? 52;
  return <Image source={require('../../assets/mark-lasso-white.png')} style={{ width: size, height: size }} resizeMode="contain" />;
}

/** A label led by the mark: "✦ Agent", "✦ Reading its notes…". */
export function Marked(props: { children: React.ReactNode; size?: number; style?: object }) {
  return (
    <View style={styles.marked}>
      <Mark size={props.size} />
      <Text style={props.style ?? styles.small}>{props.children}</Text>
    </View>
  );
}

export function Button(props: { label: string; onPress: () => void; disabled?: boolean; small?: boolean; inverse?: boolean; mark?: boolean }) {
  return (
    <Pressable
      onPress={props.onPress}
      disabled={props.disabled}
      style={[styles.button, props.small && styles.buttonSmall, props.inverse && styles.buttonInverse, props.disabled && styles.disabled, props.mark && styles.marked]}
    >
      {props.mark && <Mark size={26} />}
      <Text style={[styles.buttonLabel, props.small && styles.buttonLabelSmall, props.inverse && styles.labelInverse]}>{props.label}</Text>
    </Pressable>
  );
}

export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#ffffff' },
  body_: { flex: 1, paddingHorizontal: 40, paddingTop: 20, paddingBottom: 24, gap: 16 },
  // Ask Agent's mark: a black title bar, so it's clear you're in Ask Agent and not the page.
  header: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12, backgroundColor: '#000000', paddingHorizontal: 40, paddingVertical: 18 },
  title: { fontSize: 36, fontWeight: '700', color: '#ffffff' },
  buttonInverse: { borderColor: '#ffffff' },
  labelInverse: { color: '#ffffff' },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  big: { fontSize: 36, fontWeight: '700', color: '#000000', marginVertical: 8 },
  body: { fontSize: 26, lineHeight: 38, color: '#000000' },
  small: { fontSize: 21, lineHeight: 30, color: '#000000' },
  note: { fontSize: 24, lineHeight: 34, color: '#000000', borderWidth: 2, borderColor: '#000000', padding: 12 },
  button: { borderWidth: 3, borderColor: '#000000', borderRadius: 12, paddingVertical: 14, paddingHorizontal: 22 },
  buttonSmall: { borderWidth: 2, paddingVertical: 8, paddingHorizontal: 16 },
  buttonLabel: { fontSize: 26, color: '#000000', textAlign: 'center' },
  buttonLabelSmall: { fontSize: 22 },
  disabled: { borderStyle: 'dashed' },
  fill: { flex: 1, gap: 12 },
  marked: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginRight: 'auto' },
  pushLeft: { marginRight: 'auto' },
  stack: { gap: 14 },
  rule: { borderBottomWidth: 2, borderBottomColor: '#000000', marginVertical: 4 },
});

/**
 * A panel for writing, over a grey screen: e-ink has no shadows, so the grey backdrop
 * and the panel's heavy border say "you're writing here; the rest is behind". It sits at
 * the top because the on-screen keyboard covers the bottom half.
 */
export function ComposeSheet(props: {
  title: string;
  context?: React.ReactNode;
  value: string;
  onChange: (text: string) => void;
  placeholder: string;
  submitLabel: string;
  onSubmit: () => void;
  onCancel: () => void;
  canSubmitEmpty?: boolean;
  /** Opens the keyboard straight away; off when the note is optional and often skipped. */
  autoFocus?: boolean;
  /** Leads the submit button with the mark (for Ask). */
  submitMark?: boolean;
}) {
  return (
    <View style={sheet.backdrop}>
      <View style={sheet.panel}>
        <Text style={sheet.title}>{props.title}</Text>
        {props.context}
        <TextInput
          style={sheet.input}
          value={props.value}
          onChangeText={props.onChange}
          placeholder={props.placeholder}
          multiline
          autoFocus={props.autoFocus ?? true}
          textAlignVertical="top"
        />
        <View style={styles.row}>
          <Button label={props.submitLabel} mark={props.submitMark} onPress={props.onSubmit} disabled={!props.canSubmitEmpty && !props.value.trim()} />
          <Button label="Cancel" onPress={props.onCancel} />
        </View>
      </View>
    </View>
  );
}

const sheet = StyleSheet.create({
  // A mid grey reads as "dimmed" on e-ink without hiding that something is behind.
  backdrop: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#9a9a9a', padding: 24 },
  panel: { backgroundColor: '#ffffff', borderWidth: 5, borderColor: '#000000', borderRadius: 18, padding: 24, gap: 14 },
  title: { fontSize: 30, fontWeight: '700', color: '#000000' },
  input: { minHeight: 200, borderWidth: 3, borderColor: '#000000', borderRadius: 12, padding: 14, fontSize: 26, color: '#000000' },
});
