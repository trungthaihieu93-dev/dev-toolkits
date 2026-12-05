import type { ToolchainSpec } from '../types';

/**
 * Option keys:
 * - jdk     multi  17 | 21 | 25            (default [21], min 1; apt openjdk-N-jdk)
 * - default select 17 | 21 | 25            (default 21; not among `jdk` -> warn and use the highest selected)
 * - addons  multi  maven | gradle | jenv   (default [maven, gradle])
 *   maven via apt; gradle = latest zip -> /opt/gradle + profile.d;
 *   jenv selects the `jenv` component (see addonImplies) — not installed here.
 */
export const java: ToolchainSpec = {
  id: 'java',
  label: 'JDK (OpenJDK)',
  description: 'OpenJDK 17/21/25 (apt) -> /usr/lib/jvm, Maven, Gradle',
  addonImplies: { jenv: 'jenv' },
  options: [
    {
      key: 'jdk',
      kind: 'multi',
      label: 'JDK versions',
      choices: [
        { value: '17', label: 'OpenJDK 17', hint: 'LTS' },
        { value: '21', label: 'OpenJDK 21', hint: 'LTS' },
        { value: '25', label: 'OpenJDK 25', hint: 'LTS' },
      ],
      default: ['21'],
      min: 1,
    },
    {
      key: 'default',
      kind: 'select',
      label: 'Default JDK',
      choices: [
        { value: '17', label: 'OpenJDK 17' },
        { value: '21', label: 'OpenJDK 21' },
        { value: '25', label: 'OpenJDK 25' },
      ],
      default: '21',
    },
    {
      key: 'addons',
      kind: 'multi',
      label: 'Add-ons',
      choices: [
        { value: 'maven', label: 'Maven', hint: 'apt' },
        { value: 'gradle', label: 'Gradle', hint: 'latest zip -> /opt/gradle' },
        {
          value: 'jenv',
          label: 'jenv',
          hint: 'selects the jenv component',
          platforms: ['linux', 'macos'],
        },
      ],
      default: ['maven', 'gradle'],
    },
  ],
};
