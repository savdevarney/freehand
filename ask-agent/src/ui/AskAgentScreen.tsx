import React, { useCallback, useEffect, useState } from 'react';
import { AppState, Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { PluginManager } from 'sn-plugin-lib';
import { onPendingAsk, sparkleTapLog, takePendingAsk } from '../app/askButtons';
import { claudeSettings, forgetSettings, importSettings, SETTINGS_FILE } from '../app/agentSettings';
import { backendFor } from '../app/backends';
import {
  askFromLasso,
  askFromSelection,
  liveConversation,
  onConversationsChange,
  type PreparedLasso,
  type PreparedSelection,
  prepareLasso,
  prepareSelection,
  type Selection,
  takeOpenRequest,
} from '../app/conversations';
import { apiKey, ensurePermissions } from '../app/setup';
import type { ConversationSummary } from '../domain/conversations';
import { KEY_STEPS, runKeyStep } from '../app/apiKeyFile';
import { describeError } from '../app/describeError';
import { VERSION } from '../app/version';
import { ConversationList } from './ConversationList';
import { ConversationView } from './ConversationView';
import { Button, ComposeSheet, styles, TitleMark } from './eink';

/**
 * Ask Agent's screen. Home is the list of conversations; a new ask from the page, or a tap
 * on a ✦, opens that conversation, where its reply streams in.
 */

type View_ =
  | { kind: 'list' }
  | { kind: 'starting'; step: string }
  | { kind: 'failed'; message: string }
  | { kind: 'conversation'; conversation: ConversationSummary }
  | { kind: 'note'; selection: Selection; prepared: PreparedSelection }
  | { kind: 'lassoNote'; prepared: PreparedLasso }
  | { kind: 'settings'; note?: string };

/** What the screen needs to open a conversation it only knows by id. */
async function summaryFor(id: string): Promise<ConversationSummary | undefined> {
  const live = liveConversation(id);
  if (live) {
    return {
      id,
      createdAt: new Date().toISOString(),
      file: live.file,
      page: live.page,
      kind: live.kind,
      status: live.turn.status === 'replied' ? 'replied' : live.turn.status === 'failed' ? 'failed' : 'asking',
      preview: '',
      selection: live.selection,
      note: live.note,
      picture: live.picture,
    };
  }
  const key = await apiKey();
  return key ? (await backendFor(key, id)).get(id) : undefined;
}

export function AskAgentScreen(): React.JSX.Element {
  const [view, setView] = useState<View_>({ kind: 'list' });

  const openById = useCallback(async (id: string) => {
    try {
      const summary = await summaryFor(id);
      setView(summary ? { kind: 'conversation', conversation: summary } : { kind: 'failed', message: 'That conversation is gone: it was deleted. The ✦ on the page stays, but nothing is behind it.' });
    } catch (error) {
      setView({ kind: 'failed', message: describeError(error) });
    }
  }, []);

  /** Runs an ask waiting from the lasso menu or the PDF selection bar, if there is one. */
  const runPendingAsk = useCallback(async () => {
    const ask = takePendingAsk();
    if (!ask) {
      return;
    }
    const onStep = (step: string) => setView({ kind: 'starting', step });
    onStep('Getting ready');
    try {
      // Every ask waits for an optional note; what was picked is saved first, while it's still there.
      if (ask.kind === 'lasso') {
        setView({ kind: 'lassoNote', prepared: await prepareLasso(onStep) });
        return;
      }
      // A PDF ask waits for the note: the page is saved now, while the highlight shows.
      onStep('Saving the page');
      setView({ kind: 'note', selection: ask.selection, prepared: await prepareSelection(ask.selection) });
    } catch (error) {
      setView({ kind: 'failed', message: describeError(error) });
    }
  }, []);

  const [note, setNote] = useState('');
  const askWithNote = async (start: (onStep: (step: string) => void) => Promise<string>) => {
    const onStep = (step: string) => setView({ kind: 'starting', step });
    try {
      const id = await start(onStep);
      setNote('');
      await openById(id);
    } catch (error) {
      setView({ kind: 'failed', message: describeError(error) });
    }
  };

  // Leaving for the device's own menus or settings closes Ask Agent, so it isn't left open
  // behind them. The screen's own keyboard doesn't change the app state.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') {
        PluginManager.closePluginView();
      }
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    const unsubscribeAsks = onPendingAsk(() => {
      runPendingAsk();
    });
    // A tap on a ✦ asks for its conversation, then shows the plugin.
    const checkOpen = () => {
      const id = takeOpenRequest();
      if (id) {
        openById(id);
      }
    };
    checkOpen();
    const unsubscribeOpen = onConversationsChange(checkOpen);
    return () => {
      unsubscribeAsks();
      unsubscribeOpen();
    };
  }, [openById, runPendingAsk]);

  const close = () => PluginManager.closePluginView();

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <TitleMark />
          <Text style={styles.title}>Ask Agent</Text>
        </View>
        <Button small inverse label="Conversations" onPress={() => setView({ kind: 'list' })} />
        <Button small inverse label="Settings" onPress={() => setView({ kind: 'settings' })} />
        <Button small inverse label="Close" onPress={close} />
      </View>
      <View style={styles.body_}>

      {view.kind === 'list' && <ConversationList onOpen={c => setView({ kind: 'conversation', conversation: c })} />}

      {view.kind === 'conversation' && (
        <ConversationView key={view.conversation.id} conversation={view.conversation} onDeleted={() => setView({ kind: 'list' })} />
      )}

      {view.kind === 'starting' && <Text style={styles.big}>{view.step}…</Text>}

      {view.kind === 'failed' && (
        <>
          <Text style={styles.big}>That didn't work</Text>
          <Text style={styles.body}>{view.message}</Text>
          <Button label="Conversations" onPress={() => setView({ kind: 'list' })} />
        </>
      )}

      {view.kind === 'settings' && <Settings note={view.note} onNote={text => setView({ kind: 'settings', note: text })} />}
      </View>

      {view.kind === 'note' && (
        <ComposeSheet
          title="Ask about this passage"
          context={
            <View style={local.passage}>
              <Text style={styles.small}>From the page</Text>
              <Text style={local.passageText} numberOfLines={6}>
                {view.selection.text.trim()}
              </Text>
            </View>
          }
          value={note}
          onChange={setNote}
          placeholder="Add a note or question (optional)"
          submitLabel="Ask"
          submitMark
          canSubmitEmpty
          onSubmit={() => askWithNote(onStep => askFromSelection(view.selection, view.prepared, note, onStep))}
          onCancel={() => {
            setNote('');
            setView({ kind: 'list' });
          }}
        />
      )}

      {view.kind === 'lassoNote' && (
        <ComposeSheet
          title="Ask about what you lassoed"
          context={<Image source={{ uri: `file://${view.prepared.picture}` }} style={local.lasso} resizeMode="contain" />}
          value={note}
          onChange={setNote}
          placeholder="Add a note or question (optional)"
          submitLabel="Ask"
          submitMark
          canSubmitEmpty
          // Most notebook asks are already questions: no keyboard until the box is tapped.
          autoFocus={false}
          onSubmit={() => askWithNote(onStep => askFromLasso(view.prepared, note, onStep))}
          onCancel={() => {
            setNote('');
            setView({ kind: 'list' });
          }}
        />
      )}
    </View>
  );
}

const local = StyleSheet.create({
  passage: { backgroundColor: '#e4e4e4', borderRadius: 10, padding: 14, gap: 4 },
  passageText: { fontFamily: 'serif', fontStyle: 'italic', fontSize: 24, lineHeight: 34, color: '#000000' },
  lasso: { width: '100%', height: 220, borderWidth: 2, borderColor: '#000000' },
});

function Settings(props: { note?: string; onNote: (note: string) => void }) {
  const [keyStep, setKeyStep] = useState(0);
  const [status, setStatus] = useState({ key: false, how: '' });

  const refresh = useCallback(async () => {
    const s = await claudeSettings();
    const how = s.mode === 'agent' ? `My Claude agent (${s.agent.agentId})` : `Claude API (${s.model})`;
    setStatus({ key: Boolean(await apiKey()), how });
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const nextKeyStep = async () => {
    try {
      const missing = await ensurePermissions();
      if (missing.length > 0) {
        props.onNote(`Ask Agent needs permission to ${missing.join(', ')} first. Tap the step again and choose Always allow.`);
        return;
      }
      props.onNote(`${KEY_STEPS[keyStep]}: ${await runKeyStep(keyStep)}`);
      setKeyStep((keyStep + 1) % KEY_STEPS.length);
    } catch (error) {
      props.onNote(`${KEY_STEPS[keyStep]}: ${describeError(error)}`);
    } finally {
      refresh();
    }
  };

  const taps = sparkleTapLog();

  return (
    <ScrollView contentContainerStyle={styles.stack}>
      {props.note && <Text style={styles.note}>{props.note}</Text>}
      <Text style={styles.body}>Claude API key: {status.key ? 'ready' : 'not set up'}</Text>
      {!status.key && <Text style={styles.small}>Put claude-key.txt in Document/ask-agent, then tap the three steps in order.</Text>}
      <Button label={`${keyStep + 1}. ${KEY_STEPS[keyStep]}`} onPress={nextKeyStep} />
      <Text style={styles.body}>Reaching Claude through: {status.how}</Text>
      <Text style={styles.small}>
        To choose, put ask-agent.json in {SETTINGS_FILE.replace('/storage/emulated/0/', '')} and load it. For the Claude API, give a model, or nothing for the default:
        {' { "model": "claude-opus-5-5" }'}. For your own Claude agent, give the IDs from the Claude Console:
        {' { "agentId": "agent_…", "environmentId": "env_…" }'}, plus "vaultIds" and "memoryStoreIds" if it uses them.
      </Text>
      <View style={styles.row}>
        <Button
          label="Load ask-agent.json"
          onPress={async () => {
            try {
              props.onNote(await importSettings());
            } catch (error) {
              props.onNote(`ask-agent.json: ${describeError(error)}`);
            } finally {
              refresh();
            }
          }}
        />
        <Button
          label="Use the Claude API"
          onPress={async () => {
            await forgetSettings();
            props.onNote('Using the Claude API with the default model.');
            refresh();
          }}
        />
      </View>
      <Text style={styles.small}>
        Lasso what you wrote, in a notebook or on a PDF, then ✦ Ask in the lasso menu. Or in a PDF, select text, then ✦ Ask on the selection bar. Tap a ✦ on the page with your finger to open its conversation (not while zoomed in).
      </Text>
      {taps.length > 0 && <Text style={styles.small}>Recent ✦ taps: {taps.join(' · ')}</Text>}
      <Text style={styles.small}>Version {VERSION}</Text>
    </ScrollView>
  );
}

