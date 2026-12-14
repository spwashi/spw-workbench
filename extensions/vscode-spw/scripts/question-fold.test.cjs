// Run as --extensionTestsPath with the built extension as --extensionDevelopmentPath.
const assert = require('node:assert/strict')
const { mkdtemp, writeFile, unlink, rmdir } = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const vscode = require('vscode')

exports.run = async function run() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'spw-question-'))
  const file = path.join(dir, 'sample.spw')
  const line = '?{remember{remember{rain}}}'
  const prefix = '"🫙"\r\n' + line + '\r\n'
  const source = prefix + line
  const folded = prefix + '?{remember{?{remember{rain}}}}'
  await writeFile(file, source)
  try {
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file))
    const editor = await vscode.window.showTextDocument(doc)
    assert.equal(doc.languageId, 'spw')
    await vscode.extensions.getExtension('spwashi.spw-language').activate()
    const start = prefix.length + 11
    const offsets = () => [doc.offsetAt(editor.selection.anchor), doc.offsetAt(editor.selection.active)]
    for (const [a, b] of [[start, start + 8], [start + 14, start]]) {
      editor.selection = new vscode.Selection(doc.positionAt(a), doc.positionAt(b))
      await vscode.commands.executeCommand('spw.wrapInQuestion')
      assert.equal(doc.getText(), folded)
      assert.deepEqual(offsets(), [a + 2, b + 2])
      const actions = await vscode.commands.executeCommand('vscode.executeCodeActionProvider', doc.uri, editor.selection)
      assert.ok(actions.some(action => action.title.startsWith('Wrap in Frame')), 'selection actions remain available')
      await vscode.commands.executeCommand('undo')
      assert.equal(doc.getText(), source)
      assert.deepEqual(offsets(), [a, b])
    }
    assert.equal(doc.isDirty, false)
    console.log('Question fold passed native undo for a word and a reversed expression.')
  } finally {
    await unlink(file)
    await rmdir(dir)
  }
}
