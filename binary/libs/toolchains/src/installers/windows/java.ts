import { knownArch } from '@dev-toolchain/core';
import { addUserPath, psQuote } from '@dev-toolchain/core';
import { choiceList, choiceString } from '../../options';
import type { InstallContext, Installer } from '../../types';
import { latestGradleVersion } from '../linux/java';
import { tryAddon } from '../shared';
import {
  expandExpr,
  installZip,
  jdkDir,
  programDir,
  remoteHashExpr,
  temurinJdk,
} from './ps';

const MAVEN_CENTRAL =
  'https://repo.maven.apache.org/maven2/org/apache/maven/apache-maven';

/** JAVA_HOME for new terminals and this session, and %JAVA_HOME%\bin on the user PATH. */
function javaHomeScript(version: string): string {
  return [
    `$jh = ${expandExpr(jdkDir(version))}`,
    "[Environment]::SetEnvironmentVariable('JAVA_HOME', $jh, 'User')",
    '$env:JAVA_HOME = $jh',
    addUserPath('%JAVA_HOME%\\bin'),
    'Invoke-Native java -version',
  ].join('\n');
}

/** The newest Maven 3 from Maven Central, verified with its published sha512. */
const MAVEN_SCRIPT = [
  `[xml]$meta = ([Text.Encoding]::UTF8.GetString((Invoke-WebRequest -UseBasicParsing -Uri '${MAVEN_CENTRAL}/maven-metadata.xml').RawContentStream.ToArray()))`,
  "$mv = @($meta.metadata.versioning.versions.version | Where-Object { $_ -match '^3\\.\\d+\\.\\d+$' } | Sort-Object { [version]$_ })[-1]",
  "if (-not $mv) { throw 'could not determine the latest Maven 3 release' }",
  'Write-Output "Maven $mv"',
  installZip({
    urlExpr: `"${MAVEN_CENTRAL}/$mv/apache-maven-$mv-bin.zip"`,
    hashExpr: `(-split ([Text.Encoding]::UTF8.GetString((Invoke-WebRequest -UseBasicParsing -Uri "${MAVEN_CENTRAL}/$mv/apache-maven-$mv-bin.zip.sha512").RawContentStream.ToArray())))[0]`,
    hashAlgorithm: 'SHA512',
    dest: programDir('maven'),
    pathDirs: ['bin'],
  }),
  'Invoke-Native mvn -version',
].join('\n');

async function gradleScript(ic: InstallContext): Promise<string> {
  const version = await latestGradleVersion(ic);
  const zip = `https://services.gradle.org/distributions/gradle-${version}-bin.zip`;
  return [
    installZip({
      urlExpr: psQuote(zip),
      hashExpr: remoteHashExpr(`${zip}.sha256`),
      dest: programDir('gradle'),
      pathDirs: ['bin'],
    }),
    'Invoke-Native gradle --version',
  ].join('\n');
}

/**
 * Windows installer of `java`: Eclipse Temurin JDK zips from the Adoptium API
 * (sha256-verified) under %LOCALAPPDATA%\Programs\Temurin, so no admin rights
 * are needed (the winget packages are machine-wide only).
 */
export const javaWindows: Installer = {
  async install(ic, choices) {
    const jdks = [...choiceList(choices, 'jdk')].sort(
      (a, b) => Number(a) - Number(b),
    );
    if (jdks.length === 0) throw new Error('java: select at least one JDK');
    let def = choiceString(choices, 'default');
    const highest = jdks[jdks.length - 1] as string;
    if (!jdks.includes(def)) {
      ic.warn(
        `default JDK ${def} is not among the selected JDKs (${jdks.join(', ')}); using ${highest}`,
      );
      def = highest;
    }
    const addons = choiceList(choices, 'addons');

    for (const v of jdks) {
      ic.logger.log(`Installing Eclipse Temurin JDK ${v}`);
      await ic.runner.asUser(
        temurinJdk(v, knownArch(ic.platform)),
        `install Temurin JDK ${v}`,
      );
    }
    await ic.runner.asUser(javaHomeScript(def), `set default JDK ${def}`);

    if (addons.includes('maven')) {
      await tryAddon(ic, 'java add-on maven', () =>
        ic.runner.asUser(MAVEN_SCRIPT, 'install Maven'),
      );
    }
    if (addons.includes('gradle')) {
      await tryAddon(ic, 'java add-on gradle', async () =>
        ic.runner.asUser(await gradleScript(ic), 'install Gradle'),
      );
    }
  },
};
