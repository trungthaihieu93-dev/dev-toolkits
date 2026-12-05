/**
 * PowerShell building blocks shared by the Windows installers. Scripts run
 * inside the prelude from @dev-toolchain/core (windowsScript): errors stop the
 * step, Invoke-Native fails on a non-zero exit code, Update-SessionPath
 * reloads PATH. Literal values go through psQuote; parameters named `*Expr`
 * take PowerShell expressions written by the installers themselves.
 */
import { addUserPath, psQuote } from '@dev-toolchain/core';

/** Per-user root for tools installed from archives (no admin rights needed). */
export const PROGRAMS = '%LOCALAPPDATA%\\Programs';

/** `PROGRAMS\<name>`, kept unexpanded for the registry PATH. */
export function programDir(name: string): string {
  return `${PROGRAMS}\\${name}`;
}

/** PowerShell expression of an unexpanded path such as `%LOCALAPPDATA%\x`. */
export function expandExpr(path: string): string {
  return `[Environment]::ExpandEnvironmentVariables(${psQuote(path)})`;
}

export interface ZipInstall {
  /** PowerShell expression of the download URL. */
  urlExpr: string;
  /** PowerShell expression of the expected hash (hex); omitted = no check (only for HTTPS sources without published hashes). */
  hashExpr?: string;
  hashAlgorithm?: 'SHA256' | 'SHA512';
  /** Target folder, may use %VARS%; replaced on every install. */
  dest: string;
  /** Folders (relative to dest, '' = dest itself) to put on the user PATH. */
  pathDirs?: readonly string[];
  /** HKCU subkey holding the user PATH (tests use a throwaway key). */
  pathKey?: string;
}

/**
 * Download a zip into a temp folder, verify its hash, unpack it (tar.exe
 * when present, it is much faster than Expand-Archive) and move it to
 * `dest`. A single top-level folder in the zip becomes `dest` itself.
 */
export function installZip(spec: ZipInstall): string {
  const algorithm = spec.hashAlgorithm ?? 'SHA256';
  const lines = [
    '& {',
    "  $tmp = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid().ToString('n'))",
    '  New-Item -ItemType Directory -Path $tmp | Out-Null',
    '  try {',
    "    $zip = Join-Path $tmp 'download.zip'",
    `    $url = ${spec.urlExpr}`,
    '    Write-Output "Downloading $url"',
    '    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $zip',
  ];
  if (spec.hashExpr) {
    lines.push(
      `    $expected = [string](${spec.hashExpr})`,
      `    $actual = (Get-FileHash -Algorithm ${algorithm} -LiteralPath $zip).Hash`,
      '    if (-not $expected -or $actual -ne $expected.Trim()) { throw "checksum mismatch for $url" }',
    );
  }
  lines.push(
    "    $x = Join-Path $tmp 'x'",
    '    New-Item -ItemType Directory -Path $x | Out-Null',
    '    if (Get-Command tar.exe -ErrorAction SilentlyContinue) { Invoke-Native tar.exe -xf $zip -C $x } else { Expand-Archive -LiteralPath $zip -DestinationPath $x }',
    '    $top = @(Get-ChildItem -LiteralPath $x)',
    '    $src = if ($top.Count -eq 1 -and $top[0].PSIsContainer) { $top[0].FullName } else { $x }',
    `    $dest = ${expandExpr(spec.dest)}`,
    // Copy (TEMP may be on another drive) into a staging folder next to dest,
    // then swap with renames: an old install that is in use stays in place.
    '    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dest) | Out-Null',
    '    $new = "$dest.new"; $old = "$dest.old"',
    '    foreach ($p in $new, $old) { if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Recurse -Force } }',
    '    Copy-Item -LiteralPath $src -Destination $new -Recurse',
    '    if (Test-Path -LiteralPath $dest) { Rename-Item -LiteralPath $dest -NewName (Split-Path -Leaf $old) }',
    '    Rename-Item -LiteralPath $new -NewName (Split-Path -Leaf $dest)',
    '    if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Recurse -Force -ErrorAction SilentlyContinue }',
    '  } finally {',
    '    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue',
    '  }',
    '}',
  );
  for (const dir of spec.pathDirs ?? [])
    lines.push(
      addUserPath(dir ? `${spec.dest}\\${dir}` : spec.dest, spec.pathKey),
    );
  return lines.join('\n');
}

/** Run a remote PowerShell installer script (the vendor's documented one-liner). */
export function runRemoteScript(url: string): string {
  return `Invoke-RestMethod -UseBasicParsing -Uri ${psQuote(url)} | Invoke-Expression`;
}

/**
 * Eclipse Temurin JDK `version` from the Adoptium API (zip + its sha256),
 * unpacked per user. Returns the script; the JDK lands in jdkDir(version).
 */
export function temurinJdk(
  version: string,
  arch: 'amd64' | 'arm64',
  pathKey?: string,
): string {
  if (!/^\d+$/.test(version))
    throw new Error(`invalid JDK version: ${JSON.stringify(version)}`);
  const api = `https://api.adoptium.net/v3/assets/latest/${version}/hotspot?architecture=${arch === 'arm64' ? 'aarch64' : 'x64'}&image_type=jdk&os=windows&vendor=eclipse`;
  return [
    `$jdk = @(Invoke-RestMethod -UseBasicParsing -Uri ${psQuote(api)})[0].binary.package`,
    `if (-not $jdk) { throw ${psQuote(`no Temurin ${version} JDK for Windows`)} }`,
    installZip({
      urlExpr: '$jdk.link',
      hashExpr: '$jdk.checksum',
      dest: jdkDir(version),
      pathKey,
    }),
  ].join('\n');
}

/** Where temurinJdk puts JDK `version`. */
export function jdkDir(version: string): string {
  return programDir(`Temurin\\jdk-${version}`);
}

/** Fail the step unless `command` is on PATH, with an explanation. */
export function requireCommand(command: string, why: string): string {
  return `if (-not (Get-Command ${psQuote(command)} -ErrorAction SilentlyContinue)) { throw ${psQuote(why)} }`;
}

/**
 * PowerShell expression: the body of `url` as UTF-8 text. RawContentStream
 * works whatever content type the server sends (`.Content` is a byte array
 * for application/octet-stream).
 */
export function remoteTextExpr(url: string): string {
  return `[Text.Encoding]::UTF8.GetString((Invoke-WebRequest -UseBasicParsing -Uri ${psQuote(url)}).RawContentStream.ToArray())`;
}

/** PowerShell expression: the first word of the text at `url` (a published hash file). */
export function remoteHashExpr(url: string): string {
  return `(-split (${remoteTextExpr(url)}))[0]`;
}
