/**
 * The packaging script bundles from index.js by name, so this stays a JS file and
 * only hands over to the TypeScript entry.
 *
 * @format
 */
import { startPlugin } from './src/plugin';

startPlugin();
