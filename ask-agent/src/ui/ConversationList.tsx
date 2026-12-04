import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { type LiveConversation, liveConversations } from '../app/conversations';
import { apiKey } from '../app/setup';
import { backendFor } from '../app/backends';
import { type ConversationStatus, type ConversationSummary, previewOf, whereLabel } from '../domain/conversations';
import { Button, Marked, styles } from './eink';
import { useLive } from './useLive';

/** Home: every conversation started from the page, newest first, with the live ones up to date. */

const MARKS: Record<ConversationStatus, string> = { asking: '● asking…', replied: 'replied', failed: '✗ failed' };

const statusOfLive = (c: LiveConversation): ConversationStatus =>
  c.turn.status === 'replied' ? 'replied' : c.turn.status === 'failed' ? 'failed' : 'asking';

const fromLive = (c: LiveConversation): ConversationSummary => ({
  id: c.id,
  createdAt: new Date().toISOString(),
  file: c.file,
  page: c.page,
  kind: c.kind,
  status: statusOfLive(c),
  preview: c.turn.text ? previewOf(c.turn.text) : c.turn.step,
  selection: c.selection,
});

/** The saved list with whatever is running in this session laid over it. */
export function mergeLive(saved: ConversationSummary[], running: LiveConversation[]): ConversationSummary[] {
  const byId = new Map(running.map(c => [c.id, c]));
  const merged = saved.map(s => {
    const c = byId.get(s.id);
    return c ? { ...s, status: statusOfLive(c), preview: c.turn.text ? previewOf(c.turn.text) : s.preview || c.turn.step } : s;
  });
  const savedIds = new Set(saved.map(s => s.id));
  return [...running.filter(c => !savedIds.has(c.id)).map(fromLive), ...merged];
}

const when = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : `${date.toLocaleDateString()} ${date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
};

export function ConversationList(props: { onOpen: (c: ConversationSummary) => void }): React.JSX.Element {
  useLive();
  const [saved, setSaved] = useState<ConversationSummary[]>([]);
  const [note, setNote] = useState<string | undefined>('Loading your conversations…');

  const load = useCallback(async () => {
    setNote('Loading your conversations…');
    try {
      const key = await apiKey();
      if (!key) {
        setNote('Set up your Claude API key in Settings to start.');
        return;
      }
      setSaved(await (await backendFor(key)).list());
      setNote(undefined);
    } catch (error) {
      setNote(`Couldn't load conversations: ${error instanceof Error ? error.message : String(error)}`);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const rows = mergeLive(saved, liveConversations());

  return (
    <View style={styles.fill}>
      <View style={styles.row}>
        <Text style={[styles.body, styles.pushLeft]}>{rows.length === 1 ? '1 conversation' : `${rows.length} conversations`}</Text>
        <Button small label="Refresh" onPress={load} />
      </View>
      {note && <Text style={styles.note}>{note}</Text>}
      {rows.length === 0 && !note && (
        <Text style={styles.body}>Nothing yet. Lasso a question in a notebook, or select text in a PDF, and tap ✦ Ask.</Text>
      )}
      <ScrollView>
        {rows.map(c => (
          <Pressable key={c.id} onPress={() => props.onOpen(c)} style={local.row}>
            <View style={styles.row}>
              <Text style={[styles.body, local.where]}>{whereLabel(c)}</Text>
              {c.status === 'replied' ? <Marked size={20}>{MARKS[c.status]}</Marked> : <Text style={styles.small}>{MARKS[c.status]}</Text>}
            </View>
            {c.selection ? <Text style={styles.small} numberOfLines={1}>“{c.selection}”</Text> : null}
            {c.preview ? <Text style={styles.small} numberOfLines={2}>{c.preview}</Text> : null}
            <Text style={styles.small}>{when(c.createdAt)}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const local = StyleSheet.create({
  row: { borderBottomWidth: 2, borderBottomColor: '#000000', paddingVertical: 14, gap: 4 },
  where: { fontWeight: '700', marginRight: 'auto' },
});
