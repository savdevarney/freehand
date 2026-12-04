import { AppRegistry } from 'react-native';
import { PluginManager } from 'sn-plugin-lib';
import App from '../App';
import { name as appName } from '../app.json';
import { restoreKey } from './app/apiKeyFile';
import { iconUri } from './app/icon';
import { listenForSparkleTaps, registerAskButtons } from './app/askButtons';

export const TOOLBAR_BUTTON_ID = 100; // Keep stable: the Supernote remembers buttons by id.
const TOOLBAR = 1;

/** Order matters: register the UI, then init, then buttons (per the SDK docs). */
export function startPlugin(): void {
  AppRegistry.registerComponent(appName, () => App);
  PluginManager.init();
  PluginManager.registerButton(TOOLBAR, ['NOTE', 'DOC'], {
    id: TOOLBAR_BUTTON_ID,
    name: 'Ask Agent',
    icon: iconUri(),
    showType: 1, // open the plugin screen
  });
  // ✦ Ask in the notebook lasso menu and on the PDF selection bar.
  registerAskButtons(iconUri());
  // A finger tap on a ✦ opens its conversation, from the moment the plugin loads.
  listenForSparkleTaps();
  restoreKey();
}
