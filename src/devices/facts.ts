/** What a device is apart from how its files are read: small enough that the freehand script carries it. */

/** Everything about a device that isn't how its files are read: where it keeps things and what its files are called. */
export interface DeviceFacts {
  /** What the person calls it, and what settings.json's `tablet` says. */
  name: string
  /** The size of its screen, in inches: what a page is laid out for. */
  page: { width: number; height: number }
  /** Its folders inside the synced drive. */
  folders: { notebooks: string; documents: string }
  /** Whether a synced file is new ink from the device (a notebook, or marks), as against any other file. */
  inkFiles(name: string): boolean
  /** The files that hold a PDF's marks, by name, in the PDF's own folder. */
  marksFor(pdfName: string): string[]
  /** The PDF a synced file holds the marks of, or null when it isn't a marks file. */
  marksOf(name: string): string | null
  /**
   * How a PDF gets to the device. 'drive' (the default): into a synced folder on this computer, and
   * the sync app takes it. 'direct': to the device itself, through its own cloud or a cable, so the
   * folders below are the device's own, and `drive:` is only where Freehand keeps its records.
   */
  sends?: 'drive' | 'direct'
}
