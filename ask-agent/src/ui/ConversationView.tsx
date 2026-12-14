import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { FileUtils, PluginCommAPI, PluginFileAPI, PluginManager } from 'sn-plugin-lib';
import { deleteConversation, followUp, liveConversation } from '../app/conversations';
import { apiKey } from '../app/setup';
import { backendFor } from '../app/backends';
import { type ConversationSummary, type Turn, whereLabel } from '../domain/conversations';
import { Button, ComposeSheet, Marked, styles } from './eink';
import { newestWins } from './newestWins';
import { useLive } from './useLive';

/**
 * One conversation: what was asked, each reply, a live view of the one being written, and
 * a box for a follow-up. The turns come from the agent's session; the live turn from the
 * plugin while it runs.
 */

const firstQuestionLabel = (c: ConversationSummary) =>
  c.kind === 'pdf' && c.selection ? `“${c.selection}”` : `Your handwritten question on ${whereLabel(c)}`;

const value = (r: unknown) => (r && typeof r === 'object' && 'result' in r ? (r as { result: unknown }).result : r);

async function goToPage(c: ConversationSummary): Promise<void> {
  const open = String(value(await PluginCommAPI.getCurrentFilePath()) ?? '');
  if (open === c.file) {
    await PluginCommAPI.jumpToPage(c.page);
  } else {
    await PluginFileAPI.openFile(c.file, c.page);
  }
  await PluginManager.closePluginView();
}

export function ConversationView(props: { conversation: ConversationSummary; onDeleted: () => void }): React.JSX.Element {
  const c = props.conversation;
  useLive();
  const live = liveConversation(c.id);
  const [turns, setTurns] = useState<Turn[] | undefined>();
  const [note, setNote] = useState<string | undefined>();
  const [typed, setTyped] = useState('');
  // The lasso picture lives in the plugin's folder, which a reinstall empties.
  const [picture, setPicture] = useState<string | undefined>();
  const pictureFile = live?.picture ?? c.picture;
  useEffect(() => {
    if (pictureFile) {
      FileUtils.exists(pictureFile).then(ok => setPicture(ok ? pictureFile : undefined), () => setPicture(undefined));
    }
  }, [pictureFile]);
  // While writing a follow-up, the box sits at the top: the on-screen keyboard covers the
  // bottom half of the screen, and the plugin's screen doesn't move up for it.
  const [composing, setComposing] = useState(false);
  // Deleting asks once more, in place: there's no undo.
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const remove = async () => {
    setDeleting(true);
    try {
      await deleteConversation(c.id, c.picture);
      props.onDeleted();
    } catch (error) {
      setNote(`Couldn't delete it: ${error instanceof Error ? error.message : String(error)}`);
      setDeleting(false);
      setConfirmingDelete(false);
    }
  };

  // Reads overlap (on opening, when the reply lands, when its details are saved); the newest wins.
  const read = useRef(newestWins()).current;
  const load = useCallback(
    () =>
      read(
        async () => {
          const key = await apiKey();
          return key ? (await backendFor(key, c.id)).turns(c.id, firstQuestionLabel(c)) : undefined;
        },
        loaded => {
          if (loaded) {
            setTurns(loaded);
          }
        },
        error => setNote(`Couldn't load this conversation: ${error instanceof Error ? error.message : String(error)}`),
      ),
    [c, read],
  );

  useEffect(() => {
    load();
  }, [load]);

  // When the live turn finishes, read the conversation again so the reply is the saved one.
  const lastStatus = useRef(live?.turn.status);
  useEffect(() => {
    if (lastStatus.current !== 'replied' && live?.turn.status === 'replied') {
      load();
    }
    lastStatus.current = live?.turn.status;
  });

  const running = live && (live.turn.status === 'sending' || live.turn.status === 'asking');
  // While a turn runs, the saved history may already hold its question; the live part shows it.
  const shown = (turns ?? []).filter((t, i, all) => !(running && i === all.length - 1 && t.who === 'you' && i > 0));
  const lastSaved = shown[shown.length - 1];
  const liveReplyMissing = live?.turn.status === 'replied' && live.turn.text && !(lastSaved?.who === 'agent' && lastSaved.text === live.turn.text);

  const send = async () => {
    const text = typed.trim();
    if (!text) {
      return;
    }
    try {
      await followUp(c.id, text, {
        id: c.id,
        file: c.file,
        page: c.page,
        kind: c.kind,
        selection: c.selection,
        note: c.note,
        picture: c.picture,
        // The whole set is saved back with each turn, so keep everything it had.
        meta: {
          app: 'ask-agent',
          file: c.file,
          page: String(c.page),
          kind: c.kind,
          ...(c.selection ? { selection: c.selection } : {}),
          ...(c.note ? { note: c.note } : {}),
          ...(c.picture ? { picture: c.picture } : {}),
          ...(c.preview ? { preview: c.preview } : {}),
        },
      });
      setTyped('');
      setComposing(false);
      setNote(undefined);
    } catch (error) {
      setNote(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <View style={styles.fill}>
      {confirmingDelete ? (
        <View style={[styles.row, local.confirm]}>
          <Text style={[styles.body, local.where]}>Delete this conversation? This can't be undone.</Text>
          <Button small label={deleting ? 'Deleting…' : 'Delete'} onPress={remove} disabled={deleting} />
          <Button small label="Keep" onPress={() => setConfirmingDelete(false)} disabled={deleting} />
        </View>
      ) : (
        <View style={styles.row}>
          <Text style={[styles.body, local.where]}>{whereLabel(c)}</Text>
          <Button small label="Go to page" onPress={() => goToPage(c).catch(error => setNote(String(error)))} />
          <Button small label="Delete" onPress={() => setConfirmingDelete(true)} disabled={Boolean(running)} />
        </View>
      )}
      {live?.markProblem && <Text style={styles.small}>The ✦ couldn't be drawn on the page ({live.markProblem}); the conversation is here.</Text>}
      {note && <Text style={styles.note}>{note}</Text>}
      <ScrollView contentContainerStyle={local.turns}>
        {turns === undefined && !live && <Text style={styles.body}>Loading…</Text>}
        {(turns === undefined && live ? [{ who: 'you' as const, text: firstQuestionLabel(c) }] : shown).map((t, i) =>
          // The first question is shown as it was asked: the lassoed writing, or the passage.
          i === 0 ? (
            <QuestionTurn key={i} picture={c.kind === 'note' ? picture : undefined} selection={c.selection} note={c.note ?? live?.note} fallback={t.text} />
          ) : (
            <TurnText key={i} turn={t} />
          ),
        )}
        {liveReplyMissing && <TurnText turn={{ who: 'agent', text: live!.turn.text! }} />}
        {running && (
          <>
            {live.turn.asked && <TurnText turn={{ who: 'you', text: live.turn.asked }} />}
            <View style={local.agent}>
              <Marked>{live.turn.step || 'Thinking'}…</Marked>
              {live.turn.text ? <Text style={local.reply}>{live.turn.text}</Text> : null}
            </View>
          </>
        )}
        {live?.turn.status === 'failed' && <Text style={styles.note}>That didn't work: {live.turn.error}</Text>}
      </ScrollView>
      {!composing && (
        <View style={styles.row}>
          <Pressable style={[local.input, local.placeholder]} onPress={() => !running && setComposing(true)}>
            <Text style={styles.body}>{running ? 'Your agent is answering…' : typed || 'Ask a follow-up'}</Text>
          </Pressable>
        </View>
      )}
      {composing && (
        <ComposeSheet
          title="Your follow-up"
          value={typed}
          onChange={setTyped}
          placeholder="Ask a follow-up"
          submitLabel="Send"
          onSubmit={send}
          onCancel={() => setComposing(false)}
        />
      )}
    </View>
  );
}

/**
 * The first question as it was asked. What came from the page (the lassoed writing, or the
 * selected passage, set like printed text on grey) is kept apart from the person's own note, so
 * it's clear which is the source and which was added.
 */
function QuestionTurn(props: { picture?: string; selection?: string; note?: string; fallback: string }) {
  return (
    <View style={local.you}>
      <Text style={styles.small}>You</Text>
      {props.picture ? (
        <Image source={{ uri: `file://${props.picture}` }} style={local.picture} resizeMode="contain" />
      ) : props.selection ? (
        <View style={local.passage}>
          <Text style={styles.small}>From the page</Text>
          <Text style={local.passageText}>{props.selection}</Text>
        </View>
      ) : (
        <Text style={styles.body}>{props.fallback}</Text>
      )}
      {props.note ? (
        <View style={local.noteBlock}>
          <Text style={styles.small}>Your note</Text>
          <Text style={styles.body}>{props.note}</Text>
        </View>
      ) : null}
    </View>
  );
}

function TurnText(props: { turn: Turn }) {
  const mine = props.turn.who === 'you';
  return (
    <View style={mine ? local.you : local.agent}>
      {mine ? <Text style={styles.small}>You</Text> : <Marked>Agent</Marked>}
      <Text style={mine ? styles.body : local.reply}>{props.turn.text}</Text>
    </View>
  );
}

const local = StyleSheet.create({
  where: { fontWeight: '700', marginRight: 'auto' },
  turns: { gap: 18, paddingBottom: 24 },
  picture: { width: '100%', height: 260, borderWidth: 2, borderColor: '#000000' },
  you: { borderLeftWidth: 4, borderLeftColor: '#000000', paddingLeft: 14, gap: 4 },
  agent: { gap: 6 },
  reply: { fontSize: 28, lineHeight: 42, color: '#000000' },
  // Grey ground and a book face: this text came from the page, not from the person.
  passage: { backgroundColor: '#e4e4e4', borderRadius: 10, padding: 14, gap: 4 },
  passageText: { fontFamily: 'serif', fontStyle: 'italic', fontSize: 26, lineHeight: 38, color: '#000000' },
  noteBlock: { gap: 4, marginTop: 6 },
  confirm: { borderWidth: 3, borderColor: '#000000', borderStyle: 'dashed', padding: 12, borderRadius: 12 },
  placeholder: { justifyContent: 'center' },
  input: { flex: 1, minHeight: 72, borderWidth: 3, borderColor: '#000000', borderRadius: 12, padding: 14, fontSize: 26, color: '#000000' },
});
