import * as vscode from 'vscode'
import type { LanguageClient } from 'vscode-languageclient/node'

type FoldReply = { status: 'ready'; version: number; start: number; end: number }
  | { status: 'no-match' | 'stale' | 'ambiguous' | 'incomplete' | 'unmapped' | 'invalid-fold' }

function notice(message: string): void {
  void vscode.window.showInformationMessage(message)
}

/** Ask the server for the whole noun, then insert both boundaries in one native undo group. */
export async function wrapSelectionInQuestion(client: LanguageClient): Promise<void> {
  const editor = vscode.window.activeTextEditor
  if (!editor || editor.document.languageId !== 'spw' || editor.document.uri.scheme !== 'file'
    || editor.selections.length !== 1 || editor.selection.isEmpty) {
    return notice('Select one noun or its head word in a Spw file.')
  }
  const { document, selection } = editor
  const { version } = document
  const start = document.offsetAt(selection.start)
  const end = document.offsetAt(selection.end)
  let reply: FoldReply
  try {
    reply = await client.sendRequest<FoldReply>('spw/questionFold', {
      uri: document.uri.toString(), version, start, end,
    })
  } catch {
    return notice('The Spw language server could not check this selection.')
  }

  if (vscode.window.activeTextEditor !== editor || document.isClosed || document.version !== version
    || editor.selections.length !== 1 || !editor.selection.anchor.isEqual(selection.anchor)
    || !editor.selection.active.isEqual(selection.active) || reply?.status === 'stale') {
    return notice('The document or selection changed. Select the noun again.')
  }
  if (reply?.status !== 'ready') {
    return notice(reply?.status === 'incomplete' || reply?.status === 'unmapped'
      ? 'The parser could not map this document to complete, original source.'
      : 'Select one complete noun or its head word.')
  }
  if (reply.version !== version || reply.start !== start || !Number.isSafeInteger(reply.end)
    || reply.end < end || document.offsetAt(document.positionAt(reply.end)) !== reply.end) {
    return notice('The server returned an invalid question range.')
  }

  const applied = await editor.edit(edit => {
    edit.insert(selection.start, '?{')
    edit.insert(document.positionAt(reply.end), '}')
  }, { undoStopBefore: true, undoStopAfter: true })
  if (!applied) return notice('The question could not be applied. Check the file and try again.')
  if (document.version !== version + 1 || vscode.window.activeTextEditor !== editor) return
  const first = document.positionAt(start + 2)
  const last = document.positionAt(end + 2)
  editor.selection = selection.isReversed ? new vscode.Selection(last, first) : new vscode.Selection(first, last)
}
