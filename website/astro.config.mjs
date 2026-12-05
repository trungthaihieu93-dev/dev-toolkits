// @ts-check
import starlight from '@astrojs/starlight';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';
import starlightLinksValidator from 'starlight-links-validator';

const repo = 'https://github.com/trungthaihieu93-dev/dev-toolkits';

/** Toolchain ids; their pages moved from /ubuntu/toolchains/ to /toolchains/. */
const TOOLCHAIN_IDS = [
	'nvm-bun',
	'bun-tools',
	'go',
	'rust',
	'python',
	'pyenv',
	'java',
	'jenv',
	'flutter',
	'android',
	'cpp',
	'docker',
	'claude',
];

/** The site used to document Ubuntu only; keep its old URLs working. */
const redirects = {
	'/ubuntu/': '/overview/',
	'/ubuntu/prerequisites/': '/linux/prerequisites/',
	'/ubuntu/quick-start/': '/linux/quick-start/',
	'/ubuntu/usage/': '/usage/',
	'/ubuntu/how-it-works/': '/how-it-works/',
	'/ubuntu/troubleshooting/': '/troubleshooting/',
	'/ubuntu/toolchains/': '/toolchains/',
	...Object.fromEntries(TOOLCHAIN_IDS.map((id) => [`/ubuntu/toolchains/${id}/`, `/toolchains/${id}/`])),
};

// https://astro.build/config
export default defineConfig({
	site: 'https://linux-toolkits-docs.pages.dev',
	redirects,
	integrations: [
		starlight({
			title: 'dev-toolchain',
			description: 'Documentation for dev-toolchain: an interactive installer for developer toolchains on Linux, macOS and Windows.',
			favicon: '/favicon.svg',
			social: [{ icon: 'github', label: 'GitHub', href: repo }],
			editLink: { baseUrl: `${repo}/edit/master/website/` },
			lastUpdated: true,
			customCss: [
				'@fontsource/ibm-plex-sans/400.css',
				'@fontsource/ibm-plex-sans/400-italic.css',
				'@fontsource/ibm-plex-sans/600.css',
				'@fontsource/ibm-plex-sans/700.css',
				'@fontsource-variable/jetbrains-mono',
				'./src/styles/global.css',
			],
			components: {
				ThemeProvider: './src/components/ThemeProvider.astro',
				Hero: './src/components/TerminalHero.astro',
			},
			expressiveCode: {
				// Dark/light pair whose editor backgrounds match the code tokens in theme.css.
				themes: ['github-dark-default', 'github-light-default'],
				styleOverrides: {
					borderRadius: '0.5rem',
					borderColor: 'var(--sl-color-hairline-light)',
					codeFontFamily: 'var(--__sl-font-mono)',
					uiFontFamily: 'var(--__sl-font)',
					frames: {
						frameBoxShadowCssValue: 'none',
						editorActiveTabIndicatorTopColor: 'var(--sl-color-accent)',
						terminalTitlebarDotsForeground: 'var(--tk-term-dots)',
					},
				},
			},
			plugins: [starlightLinksValidator()],
			sidebar: [
				'overview',
				{ label: 'Linux', items: ['linux/prerequisites', 'linux/quick-start'] },
				{ label: 'macOS', items: ['macos/prerequisites', 'macos/quick-start'] },
				{ label: 'Windows', items: ['windows/prerequisites', 'windows/quick-start'] },
				{ label: 'Guides', items: ['usage', 'how-it-works', 'troubleshooting'] },
				{
					label: 'Toolchains',
					collapsed: true,
					// Reference index first, then the generated pages in catalog order.
					items: [{ autogenerate: { directory: 'toolchains' } }],
				},
			],
		}),
	],
	vite: {
		plugins: [tailwindcss()],
	},
});
