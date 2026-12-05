/**
 * Shell-file edits macOS installers share. All of them run as the user.
 */
import {
  addRcBlock,
  brewInstall,
  shQuote,
  userProfileMarker,
  writeUserProfileBlock,
} from '@dev-toolchain/core';

/**
 * addRcBlock for macOS: a missing ~/.zshrc (zsh is the default shell, and a
 * fresh account may have none) or ~/.bashrc is created.
 */
export function macRcBlock(
  name: string,
  body: string,
  skipRegex?: string,
): string {
  return addRcBlock(name, body, skipRegex, { create: true });
}

/**
 * writeUserProfileBlock that replaces an existing block of the same name
 * first, so a changed body (such as another default JDK) takes effect on a
 * rerun. Removes the blank line printed before the old block too. Uses awk
 * and a temp file instead of `sed -i`, whose syntax differs on BSD.
 */
export function replaceUserProfileBlock(name: string, body: string): string {
  const add = writeUserProfileBlock(name, body);
  const start = userProfileMarker(name);
  const end = `# <<< devtools-${name} <<<`;
  const awk = [
    'skip { if ($0 == e) skip = 0; next }',
    '$0 == s { skip = 1; blank = 0; next }',
    'blank { print ""; blank = 0 }',
    '$0 == "" { blank = 1; next }',
    '{ print }',
    'END { if (blank) print "" }',
  ].join(' ');
  return [
    'for f in "$HOME/.zprofile" "$HOME/.bash_profile" "$HOME/.profile"; do',
    `  if [ -f "$f" ] && grep -qF ${shQuote(start)} "$f"; then`,
    `    awk -v s=${shQuote(start)} -v e=${shQuote(end)} ${shQuote(awk)} "$f" > "$f.devtools-tmp"`,
    // cat keeps the file's inode, mode and any symlink pointing at it.
    '    cat "$f.devtools-tmp" > "$f"',
    '    rm -f "$f.devtools-tmp"',
    '  fi',
    'done',
    add,
  ].join('\n');
}

/**
 * User script: brew-install `pkgs` (bulk, then one by one), then run
 * `verify`. brewInstall never fails on its own, so the verify command is
 * what makes a missing package fail the step.
 */
export function brewStep(pkgs: readonly string[], verify: string): string {
  return [brewInstall(pkgs), verify].join('\n');
}
