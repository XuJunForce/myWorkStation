// This function is for built-in help and bundled guides only. Payloads, file
// contents and native RPC responses never pass through it.
export function workstationHelp(text: string): string {
  if (process.env.WORK_CLI_AGEC_INVOKED !== '1') return text
  return text
    .replaceAll(' or \x60orca.exe\x60, not \x60orca.cmd\x60.', '.')
    .replace(/\x60ORCA\x60 is (?:a placeholder for the executable you resolved in the stub; substitute it before running|the executable your skill file told you to pick)\./g,
      '\x60work-cli agec\x60 is the workstation command prefix.')
    .replace(/(?<![\w./@$-])ORCA(?=[\s\x60]|$)/g, 'work-cli agec')
    .replaceAll('ORCA_PAIRING_CODE or ORCA_ENVIRONMENT', '--pairing-code or --environment')
    .replaceAll('an orca://pair?... code', 'a pairing link')
    .replaceAll('an orca://pair?...', 'a pairing link')
    .replaceAll('/Users/me/orca/workspaces/orca/', '/Users/me/agec/workspaces/agec/')
    .replaceAll('~/.orca/bots/', '<workstation-profile>/bots/')
    .replace(/(?<![\w./@])Orca(?![\w/]|\.[a-zA-Z])/g, 'agec')
    .replace(/(?<![\w./@-])orca(?:-ide)?(?=[\s\x60]|$)/g, 'work-cli agec')
    .replace(/(?<![\w./@-])orca-(?=cli\b|computer-use\b|emulator\b|jira\b|linear\b|per-workspace-env\b|plugin-authoring\b)/g, 'agec-')
}
