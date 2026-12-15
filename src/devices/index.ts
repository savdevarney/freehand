/** The devices Freehand knows. Adding one is a folder in src/devices/ and an entry here. */
import type { Device } from './device.ts'
import { remarkableFacts } from './remarkable/files.ts'
import { remarkable } from './remarkable/index.ts'
import { supernoteFacts } from './supernote/files.ts'
import { supernote } from './supernote/notebook.ts'

export const DEVICES: Record<string, Device> = {
  supernote: { ...supernoteFacts, reader: supernote },
  remarkable: { ...remarkableFacts, reader: remarkable },
}

/** The device settings.json's `tablet` names. A setting that is missing or names none Freehand knows is a Supernote, as every setting was before there was a choice. */
export function deviceNamed(tablet?: string): Device {
  return tablet !== undefined && Object.hasOwn(DEVICES, tablet) ? DEVICES[tablet] : DEVICES.supernote
}
