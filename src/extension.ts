import * as vscode from 'vscode';
import { MarkdownEditorProvider } from './markdownEditorProvider';
import { convertMathDelimiters } from './mathDelimiters';
import { computeChange, type TextChange } from './textDiff';

export function activate(context: vscode.ExtensionContext): void {
  const provider = MarkdownEditorProvider.register(context);
  context.subscriptions.push(
    vscode.commands.registerCommand('mdWysiwyg.openEditor', (uri?: vscode.Uri) =>
      reopenWith(provider, uri, MarkdownEditorProvider.viewType),
    ),
    vscode.commands.registerCommand('mdWysiwyg.openSource', (uri?: vscode.Uri) => reopenWith(provider, uri, 'default')),
    vscode.commands.registerCommand('mdWysiwyg.toggleEditor', (uri?: vscode.Uri) => {
      const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
      const inWysiwyg = input instanceof vscode.TabInputCustom && input.viewType === MarkdownEditorProvider.viewType;
      return reopenWith(provider, uri, inWysiwyg ? 'default' : MarkdownEditorProvider.viewType);
    }),
    vscode.commands.registerCommand('mdWysiwyg.openEditorToSide', async (uri?: vscode.Uri) => {
      const target = uri instanceof vscode.Uri ? uri : activeResource();
      if (target) {
        await vscode.commands.executeCommand('vscode.openWith', target, MarkdownEditorProvider.viewType, {
          viewColumn: vscode.ViewColumn.Beside,
          preserveFocus: true,
        });
      }
    }),
    vscode.commands.registerCommand('mdWysiwyg.convertMath', (uri?: vscode.Uri) => convertMath(provider, uri)),
  );
}

export function deactivate(): void {}

/**
 * Opens `uri` with the given editor in the current group and closes the tab it
 * replaces, so switching between source and WYSIWYG feels like a toggle.
 */
async function reopenWith(provider: MarkdownEditorProvider, uri: vscode.Uri | undefined, viewType: string): Promise<void> {
  const target = uri instanceof vscode.Uri ? uri : activeResource();
  if (!target) {
    void vscode.window.showInformationMessage(vscode.l10n.t('Open a Markdown file first.'));
    return;
  }

  const group = vscode.window.tabGroups.activeTabGroup;
  const previous = group.activeTab;
  // Keystrokes from just before the switch may not have reached the document,
  // and the WYSIWYG tab holding them is about to close.
  await provider.sync(target);
  await vscode.commands.executeCommand('vscode.openWith', target, viewType, { viewColumn: group.viewColumn });

  // Only close a clean tab: closing a dirty one could prompt to save or discard.
  if (previous && !previous.isDirty && previous !== group.activeTab && tabResource(previous)?.toString() === target.toString()) {
    await vscode.window.tabGroups.close(previous, true);
  }
}

/**
 * Rewrites `\(…\)` and `\[…\]` math in the markdown source as `$…$` and `$$…$$`.
 * This works on the document rather than in the WYSIWYG editor, whose parser
 * reads the delimiters as escaped brackets and drops the backslashes.
 */
async function convertMath(provider: MarkdownEditorProvider, uri: vscode.Uri | undefined): Promise<void> {
  const target = uri instanceof vscode.Uri ? uri : activeResource();
  if (!target) {
    void vscode.window.showInformationMessage(vscode.l10n.t('Open a Markdown file first.'));
    return;
  }

  await provider.sync(target);
  const document = await vscode.workspace.openTextDocument(target);
  const original = document.getText();
  const { changes, converted, skipped } = convertMathDelimiters(original);
  const skippedNote = skipped > 0 ? vscode.l10n.t('{0} could not be converted safely and were left as is.', skipped) : '';
  if (converted === 0) {
    const none = vscode.l10n.t('No \\(…\\) or \\[…\\] math to convert.');
    void vscode.window.showInformationMessage([none, skippedNote].filter(Boolean).join(' '));
    return;
  }
  if (!(await applyChanges(document, changes))) {
    void vscode.window.showErrorMessage(vscode.l10n.t('Failed to edit the document.'));
    return;
  }

  // The WYSIWYG editor's own undo history doesn't include this change.
  const result = document.getText();
  const undo = vscode.l10n.t('Undo');
  const done = vscode.l10n.t('Formulas converted: {0}.', converted);
  if ((await vscode.window.showInformationMessage([done, skippedNote].filter(Boolean).join(' '), undo)) !== undo) {
    return;
  }
  await provider.sync(target);
  const current = await vscode.workspace.openTextDocument(target);
  if (current.getText() === result) {
    await applyChanges(current, [computeChange(result, original)!]);
  } else {
    void vscode.window.showWarningMessage(
      vscode.l10n.t('The document has changed since the conversion. Undo it in the source editor instead.'),
    );
  }
}

function applyChanges(document: vscode.TextDocument, changes: TextChange[]): Thenable<boolean> {
  const edit = new vscode.WorkspaceEdit();
  for (const { start, end, text } of changes) {
    edit.replace(document.uri, new vscode.Range(document.positionAt(start), document.positionAt(end)), text);
  }
  return vscode.workspace.applyEdit(edit);
}

function activeResource(): vscode.Uri | undefined {
  const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
  return (tab && tabResource(tab)) ?? vscode.window.activeTextEditor?.document.uri;
}

function tabResource(tab: vscode.Tab): vscode.Uri | undefined {
  const input = tab.input;
  if (input instanceof vscode.TabInputText || input instanceof vscode.TabInputCustom) {
    return input.uri;
  }
  return undefined;
}
