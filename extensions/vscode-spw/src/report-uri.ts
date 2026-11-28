/**
 * Where a report lives: one stable address per report and source, so running
 * the same report again lands on the tab it already has.
 *
 * Pure, so the naming is tested without an editor host; report-surface.ts is
 * the VS Code side.
 */

export const REPORT_SCHEME = 'spw-report'

export type ReportLanguage = 'markdown' | 'json' | 'spw' | 'plaintext'

/** The extension a report's name takes, from which VS Code picks its language. */
const EXTENSION: Readonly<Record<ReportLanguage, string>> = {
  markdown: 'md',
  json: 'json',
  spw: 'spw',
  plaintext: 'txt',
}

/** `Spw source inspection` → `spw-source-inspection`; `spw particleField` → `spw-particle-field`. */
export function reportSlug(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug || 'report'
}

/**
 * The path a report opens at: the source file's name as the folder, the
 * report as the file, so a tab reads `spw-form.md` and its path says which
 * file it read. A report with no source sits at the root.
 */
export function reportPath(title: string, language: ReportLanguage, sourcePath?: string): string {
  const file = `${reportSlug(title)}.${EXTENSION[language]}`
  const sourceName = sourcePath?.split(/[\\/]/).filter(Boolean).pop()
  return sourceName ? `/${sourceName}/${file}` : `/${file}`
}
