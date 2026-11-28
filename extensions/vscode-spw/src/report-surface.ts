/**
 * Report surface — where every Spw report opens: CLI instrument receipts,
 * language-server probe cards, form and geometry readings.
 *
 * A report is a read-only document under the spw-report: scheme, served from
 * memory by one content provider. It has nothing to save, so closing it asks
 * nothing (an untitled buffer asked every time); running the same report on
 * the same file again refreshes the tab it already has instead of stacking
 * another; the language follows the name's extension. Reports sit outside the
 * language client's file selector, so the server never analyzes one.
 */

import * as vscode from 'vscode'
import { REPORT_SCHEME, reportPath, type ReportLanguage } from './report-uri'

export type { ReportLanguage }

export interface ReportOptions {
  /** The file the report reads; names the tab's folder and keeps reports of two files apart. */
  source?: vscode.Uri
  /** Open beside the active editor (the default) or in it. */
  beside?: boolean
}

const contents = new Map<string, string>()
const changed = new vscode.EventEmitter<vscode.Uri>()

export function registerReportSurface(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    changed,
    vscode.workspace.registerTextDocumentContentProvider(REPORT_SCHEME, {
      onDidChange: changed.event,
      provideTextDocumentContent: (uri) => contents.get(uri.toString()) ?? '',
    }),
    vscode.workspace.onDidCloseTextDocument((document) => {
      if (document.uri.scheme === REPORT_SCHEME) contents.delete(document.uri.toString())
    }),
  )
}

/** Open a report, or refresh it in place when its tab is already open. */
export async function showReport(
  title: string,
  content: string,
  language: ReportLanguage,
  options: ReportOptions = {},
): Promise<void> {
  const uri = vscode.Uri.from({
    scheme: REPORT_SCHEME,
    path: reportPath(title, language, options.source?.path),
    query: options.source ? `source=${encodeURIComponent(options.source.toString())}` : '',
  })
  contents.set(uri.toString(), content)
  // An open tab re-reads its content; a closed one reads it fresh on open.
  changed.fire(uri)
  const document = await vscode.workspace.openTextDocument(uri)
  if (document.languageId !== language) await vscode.languages.setTextDocumentLanguage(document, language)
  await vscode.window.showTextDocument(document, {
    preview: true,
    ...(options.beside === false ? {} : { viewColumn: vscode.ViewColumn.Beside }),
  })
}
