/**
 * The Freehand panel: a button in every Google Doc's side panel (a Google Workspace add-on,
 * installed for yourself from the script editor: Deploy, Test deployments, Install).
 *
 * It shows what the Doc's tag says and what was last sent, and sends the Doc as a proof or a
 * reading copy, with a folder on the e-ink device for copies. A click drops a request into the inbox,
 * so the send itself runs in the every-minute job (a panel action must finish in seconds; making a
 * PDF can take half a minute). The tag line is still the record: the job writes it once sent.
 */

import {
  PRESETS, checkPage, folderPath, pageWords, parseRecordName, parseTag, readPage, resolvePage, withTag,
  type Mode, type OwnPresets, type Tag,
} from '../src/core.ts'
import { firstLive } from './paper.ts'

type Event = GoogleAppsScript.Addons.EventObject

interface PanelSettings { documents?: { folderId: string }; copies: { folderId: string }; proofs: { folderId: string }; sent: { folderId: string }; inbox?: { folderId: string }; page?: string; presets?: OwnPresets }

function panelSettings(): PanelSettings {
  const id = PropertiesService.getScriptProperties().getProperty('FREEHAND_FOLDER_ID') || ''
  const file = firstLive(DriveApp.getFolderById(id).getFilesByName('settings.json'))
  if (!file) throw new Error('No settings.json in the freehand folder.')
  return JSON.parse(file.getBlob().getDataAsString()) as PanelSettings
}

function panelInbox(s: PanelSettings): GoogleAppsScript.Drive.Folder {
  if (s.inbox) return DriveApp.getFolderById(s.inbox.folderId)
  const parent = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('FREEHAND_FOLDER_ID') || '')
  return firstLive(parent.getFoldersByName('inbox')) || parent.createFolder('inbox')
}

/** Folders on the e-ink device a copy can go to: the documents folder's subfolders, two levels deep. */
function tabletFolders(s: PanelSettings): string[] {
  if (!s.documents) return []
  const out: string[] = []
  const top = DriveApp.getFolderById(s.documents.folderId).getFolders()
  while (top.hasNext()) {
    const f = top.next()
    const name = f.getName()
    if (name === 'proofs') continue
    out.push(name)
    const inner = f.getFolders()
    while (inner.hasNext()) out.push(`${name}/${inner.next().getName()}`)
  }
  return out.sort()
}

/** The last proof and copy sent of this Doc, read from the records. */
function lastSent(s: PanelSettings, title: string): { proof?: string; copy?: string } {
  const out: { proof?: string; copy?: string } = {}
  let proofRound = 0, copyRound = 0
  const files = DriveApp.getFolderById(s.sent.folderId).getFiles()
  while (files.hasNext()) {
    const n = files.next().getName()
    if (!n.endsWith('.json') || n.endsWith('.applied.json')) continue
    const p = parseRecordName(n.slice(0, -'.json'.length))
    if (!p || p.title !== title) continue
    if (p.mode === 'proof' && p.round > proofRound) { proofRound = p.round; out.proof = `proof ${p.round}, ${p.date}` }
    if (p.mode === 'copy' && p.round > copyRound) { copyRound = p.round; out.copy = `copy ${p.round}, ${p.date}` }
  }
  return out
}

/**
 * The page to send on: the person's default first, then every preset this mode can use (a proof
 * needs somewhere to write), their own included, then whatever the tag already says.
 */
function pagePicker(s: PanelSettings, mode: Mode, tag: Tag | null): GoogleAppsScript.Card_Service.SelectionInput {
  const own = s.presets || {}
  const usual = readPage(s.page, own)
  const current = tag && tag.mode === mode ? tag.page || '' : ''
  const picker = CardService.newSelectionInput().setType(CardService.SelectionInputType.DROPDOWN).setFieldName(`${mode}Page`).setTitle('Page')
  let usualWords = ''
  try { const page = resolvePage([usual]); checkPage(mode, page); usualWords = pageWords(page) } catch { /* their default can't be a proof: don't offer it */ }
  if (usualWords) picker.addItem(`Your usual page (${usualWords})`, '', !current)
  const names = [...Object.keys(PRESETS).map((name) => [name, `${name}: ${PRESETS[name as keyof typeof PRESETS].about}`]), ...Object.keys(own).map((name) => [name, `${name}: ${own[name]}`])]
  let listed = !current
  for (const [name, label] of names) {
    try { checkPage(mode, resolvePage([usual, readPage(name, own)])) } catch { continue }
    picker.addItem(label, name, name === current)
    if (name === current) listed = true
  }
  if (!listed) picker.addItem(current, current, true)
  return picker
}

function card(e: Event, notice?: string): GoogleAppsScript.Card_Service.Card {
  const header = CardService.newCardHeader().setTitle('Freehand').setSubtitle('Pen first: send this Doc to your e-ink device')
  const builder = CardService.newCardBuilder().setHeader(header)
  const doc = e.docs
  if (!doc || !doc.id) {
    builder.addSection(CardService.newCardSection()
      .addWidget(CardService.newTextParagraph().setText('Freehand needs your OK to read this Doc.'))
      .addWidget(CardService.newButtonSet().addButton(CardService.newTextButton().setText('Allow for this Doc').setOnClickAction(CardService.newAction().setFunctionName('allowThisDoc')))))
    return builder.build()
  }
  const s = panelSettings()
  const file = DriveApp.getFileById(doc.id)
  const tag = parseTag(file.getDescription())
  const sent = lastSent(s, file.getName())
  const status = CardService.newCardSection().setHeader('This Doc')
  if (notice) status.addWidget(CardService.newTextParagraph().setText(`<b>${notice}</b>`))
  status.addWidget(CardService.newDecoratedText().setTopLabel('Tag').setText(tag ? withTag('', tag) : 'none yet').setWrapText(true))
  status.addWidget(CardService.newDecoratedText().setTopLabel('Last sent').setText([sent.proof, sent.copy].filter(Boolean).join(' · ') || 'never').setWrapText(true))
  builder.addSection(status)

  const sendProof = CardService.newAction().setFunctionName('sendFromPanel').setParameters({ docId: doc.id, mode: 'proof' })
  builder.addSection(CardService.newCardSection().setHeader('Proof')
    .addWidget(CardService.newTextParagraph().setText('A round of edits: mark it up, tick Done, and your edits come back into this Doc.'))
    .addWidget(pagePicker(s, 'proof', tag))
    .addWidget(CardService.newButtonSet().addButton(CardService.newTextButton().setText('Send as a proof').setTextButtonStyle(CardService.TextButtonStyle.FILLED).setOnClickAction(sendProof))))

  const folders = CardService.newSelectionInput().setType(CardService.SelectionInputType.DROPDOWN).setFieldName('folder').setTitle('Folder on the e-ink device')
  const current = tag?.folder || ''
  for (const f of tabletFolders(s)) folders.addItem(f, f, f === current)
  const sendCopy = CardService.newAction().setFunctionName('sendFromPanel').setParameters({ docId: doc.id, mode: 'copy' })
  builder.addSection(CardService.newCardSection().setHeader('Reading copy')
    .addWidget(CardService.newTextParagraph().setText('Kept current on the e-ink device; your marks become notes, never edits.'))
    .addWidget(folders)
    .addWidget(pagePicker(s, 'copy', tag))
    .addWidget(CardService.newButtonSet().addButton(CardService.newTextButton().setText('Send as a reading copy').setOnClickAction(sendCopy))))
  return builder.build()
}

// ---------------------------------------------------------------------------------------------
// Entry points (top-level functions in dist/Code.js, named in appsscript.json)

export function onDocsHomepage(e: Event): GoogleAppsScript.Card_Service.Card {
  return card(e)
}

export function onFileScopeGranted(e: Event): GoogleAppsScript.Card_Service.Card {
  return card(e)
}

export function allowThisDoc(): GoogleAppsScript.Card_Service.EditorFileScopeActionResponse {
  return CardService.newEditorFileScopeActionResponseBuilder().requestFileScopeForActiveDocument().build()
}

/** A click: queue the send, remember a copy's folder and page in the tag, and say what happens next. */
export function sendFromPanel(e: Event): GoogleAppsScript.Card_Service.ActionResponse {
  const docId = e.commonEventObject.parameters.docId
  const mode: Mode = e.commonEventObject.parameters.mode === 'copy' ? 'copy' : 'proof'
  const picked = e.commonEventObject.formInputs?.folder?.['']?.stringInputs?.value?.[0]
  const folder = mode === 'copy' ? folderPath(picked).join('/') || undefined : undefined
  const page = e.commonEventObject.formInputs?.[`${mode}Page`]?.['']?.stringInputs?.value?.[0] || undefined
  const s = panelSettings()
  const file = DriveApp.getFileById(docId)
  if (mode === 'copy') {
    // A copy is standing: say so in the tag, with its folder, so it's kept current from now on.
    const tag = parseTag(file.getDescription())
    file.setDescription(withTag(file.getDescription(), { mode: 'copy', requested: false, folder, page, updated: tag?.mode === 'copy' ? tag.updated : undefined }))
  }
  const request = { op: 'send', docId, mode, folder, page }
  panelInbox(s).createFile(`panel-${docId}-${Date.now()}.json`, JSON.stringify(request), 'application/json')
  const notice = mode === 'proof'
    ? 'Sending a proof. It will be in your proofs folder within a minute; then sync.'
    : `Sending a reading copy to ${folder || 'your copies folder'} within a minute; then sync.`
  return CardService.newActionResponseBuilder()
    .setNotification(CardService.newNotification().setText(notice))
    .setNavigation(CardService.newNavigation().updateCard(card(e, notice)))
    .build()
}
