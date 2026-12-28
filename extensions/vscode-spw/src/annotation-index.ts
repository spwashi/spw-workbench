import * as vscode from 'vscode'
import { AnnotationRefreshCoordinator } from './annotation-refresh'
import type { SpwAnnotationKind, SpwAnnotationRecord, SpwCustomRequestClient } from './lsp/custom-requests'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type AnnotationKind = SpwAnnotationKind

export interface AnnotationEntry {
    /** The file containing this annotation */
    file: vscode.Uri
    /** Zero-based line number */
    line: number
    /** Which flavour: #word, #:word, #!word, #>word, ##>word, ~#word(reading) */
    kind: AnnotationKind
    /** The identifier after the sigil prefix (e.g. "physics" from #:physics) */
    name: string
    /** The reading an `apposition` carries: "living system" from ~#lens(living system) */
    body?: string
    /** Enclosing ^["section"] label, if any */
    sectionLabel?: string
    /** Full nested frame path active at this line */
    framePath: string[]
}

// ---------------------------------------------------------------------------
// AnnotationIndex
// ---------------------------------------------------------------------------

export class AnnotationIndex {
    private entries: AnnotationEntry[] = []
    private byName = new Map<string, AnnotationEntry[]>()
    private byFile = new Map<string, AnnotationEntry[]>()
    private disposables: vscode.Disposable[] = []
    private updatedEmitter = new vscode.EventEmitter<void>()
    private readonly coordinator: AnnotationRefreshCoordinator<SpwAnnotationRecord[]>
    readonly onDidUpdate = this.updatedEmitter.event

    constructor(private readonly requests: SpwCustomRequestClient) {
        this.coordinator = new AnnotationRefreshCoordinator(
            () => this.requests.annotations(),
            (rawEntries) => this.applyEntries(rawEntries),
        )
    }

    // -- lifecycle -----------------------------------------------------------

    async activate(): Promise<void> {
        // Refresh whenever the server publishes an updated index (initial scan,
        // editor save, or external file create/modify/delete on disk).
        const sub = this.requests.onIndexUpdated?.(() => this.coordinator.schedule())
        if (sub) this.disposables.push(sub)

        await this.rebuild()
    }

    dispose(): void {
        this.coordinator.dispose()
        this.updatedEmitter.dispose()
        this.disposables.forEach(d => d.dispose())
    }

    // -- build ---------------------------------------------------------------

    async rebuild(): Promise<void> {
        await this.coordinator.refreshNow()
    }

    private applyEntries(rawEntries: SpwAnnotationRecord[]): void {
        this.entries = []
        this.byName.clear()
        this.byFile.clear()

        for (const raw of rawEntries) {
            const entry: AnnotationEntry = {
                file: vscode.Uri.parse(raw.uri),
                line: raw.line,
                kind: raw.kind,
                name: raw.name,
                body: raw.body,
                sectionLabel: raw.sectionLabel,
                framePath: raw.framePath,
            }

            this.entries.push(entry)

            // As on the server, a reading is not one more entry for the concept
            // it shares a name with, so appositions stay out of the name map.
            if (entry.kind !== 'apposition') {
                const nameArr = this.byName.get(entry.name) || []
                nameArr.push(entry)
                this.byName.set(entry.name, nameArr)
            }

            const fileKey = entry.file.toString()
            const fileArr = this.byFile.get(fileKey) || []
            fileArr.push(entry)
            this.byFile.set(fileKey, fileArr)
        }

        this.updatedEmitter.fire()
    }

    // -- queries -------------------------------------------------------------

    /** Particle and datum entries matching annotation name (e.g. "physics"); appositions are not included */
    lookup(name: string): AnnotationEntry[] {
        return this.byName.get(name) || []
    }

    /** All annotations in a specific file */
    forFile(uri: vscode.Uri): AnnotationEntry[] {
        return this.byFile.get(uri.toString()) || []
    }

    /** All unique annotation names */
    allNames(): string[] {
        return [...this.byName.keys()].sort()
    }

    /** All entries grouped by name */
    conceptClusters(): Map<string, AnnotationEntry[]> {
        return new Map(this.byName)
    }

    /** Total indexed annotation count */
    get size(): number {
        return this.entries.length
    }

    /** All entries (for workspace symbol search) */
    all(): AnnotationEntry[] {
        return this.entries
    }

    /** Search entries by name, or by an apposition's reading (for filtered queries) */
    search(query: string): AnnotationEntry[] {
        const q = query.toLowerCase()
        return this.entries.filter(e => e.name.toLowerCase().includes(q) || (e.body?.toLowerCase().includes(q) ?? false))
    }
}
