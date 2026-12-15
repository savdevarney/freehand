import { defineConfig } from 'astro/config'
import starlight from '@astrojs/starlight'
import starlightTypeDoc, { typeDocSidebarGroup } from 'starlight-typedoc'

/**
 * The Freehand docs, at freehand.sh/docs. They build into ../site/docs, next to the landing page,
 * so one deploy of site/ carries both.
 *
 * The sidebar follows Diátaxis (diataxis.fr): four kinds of page, with a section for the devices, each answering a different need.
 *   Tutorials     learn by doing, one path with nothing to decide
 *   How-to guides get a specific job done
 *   Devices       the guides for one device: a Supernote, and a reMarkable (early preview)
 *   Reference     look a fact up, written from the code wherever it can be
 *   Explanation   understand why it is the way it is
 */
export default defineConfig({
  site: 'https://freehand.sh',
  base: '/docs',
  outDir: '../site/docs',
  trailingSlash: 'always',
  // The device guides moved under /docs/devices/. The old addresses still reach them.
  redirects: {
    '/how-to/read-supernote-notebooks': '/docs/devices/supernote/read-supernote-notebooks/',
    '/how-to/put-an-image-in-a-notebook': '/docs/devices/supernote/put-an-image-in-a-notebook/',
    '/how-to/set-up-ask-agent': '/docs/devices/supernote/set-up-ask-agent/',
    '/how-to/use-a-remarkable': '/docs/devices/remarkable/',
  },
  devToolbar: { enabled: false },
  // Every stylesheet is a file, never a <style> in the page: the docs' Content-Security-Policy allows no inline styles.
  build: { inlineStylesheets: 'never' },
  integrations: [
    starlight({
      title: 'freehand',
      description: 'Docs for Freehand: send documents to an e-ink device as PDFs to mark up by hand, and bring the marks back.',
      favicon: '/favicon.svg',
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/savdevarney/freehand' }],
      head: [
        { tag: 'meta', attrs: { name: 'color-scheme', content: 'light dark' } },
        // The same card freehand.sh shows when a link is shared.
        { tag: 'meta', attrs: { property: 'og:image', content: 'https://freehand.sh/images/og.png' } },
        { tag: 'meta', attrs: { property: 'og:image:width', content: '1200' } },
        { tag: 'meta', attrs: { property: 'og:image:height', content: '630' } },
        { tag: 'meta', attrs: { property: 'og:image:alt', content: 'A drawn e-ink device with a proof marked by pen, beside the freehand wordmark and the words keep your pen in the loop. freehand.sh, for Supernote, Google Docs and Claude.' } },
      ],
      customCss: ['./src/styles/freehand.css'],
      // Light or dark as the reader's system is, like the site: no theme switch, and no script to apply one.
      components: {
        SiteTitle: './src/components/SiteTitle.astro',
        ThemeProvider: './src/components/Nothing.astro',
        ThemeSelect: './src/components/Nothing.astro',
      },
      expressiveCode: {
        // The second theme answers prefers-color-scheme in the stylesheet, with no script.
        themes: ['github-light', 'github-dark'],
        useDarkModeMediaQuery: true,
        useStarlightDarkModeSwitch: false,
        useStarlightUiThemeColors: false,
        styleOverrides: {
          borderColor: 'var(--ink)',
          borderWidth: '2px',
          borderRadius: '10px 4px 12px 4px / 4px 11px 4px 10px',
          codeFontFamily: "ui-monospace, 'SF Mono', Menlo, Consolas, monospace",
          codeFontSize: '0.85rem',
        },
      },
      plugins: [
        // The TypeScript API, written from the code each time the docs build: the modules that
        // docs/extending.md tells people to build on. (The package has no `exports` map yet.)
        starlightTypeDoc({
          entryPoints: ['../src/core.ts', '../src/place.ts', '../src/watch.ts', '../cli/place.ts', '../cli/watcher.ts', '../cli/config.ts'],
          tsconfig: '../tsconfig.json',
          output: 'reference/api',
          sidebar: { label: 'TypeScript API', collapsed: true },
          typeDoc: { readme: './api-intro.md' },
        }),
      ],
      sidebar: [
        { label: 'Tutorials', items: [{ autogenerate: { directory: 'tutorials' } }] },
        // Local first: everything in the first group runs on the person's own computer. The cloud is a step up from it.
        {
          label: 'How-to guides',
          items: [
            {
              label: 'The loop on your computer',
              items: ['how-to/have-your-ai-set-it-up', 'how-to/send-a-doc-or-file', 'how-to/choose-a-page', 'how-to/keep-a-repo-on-paper', 'how-to/apply-a-proof', 'how-to/turn-a-copys-marks-into-notes',
                'how-to/review-your-marks', 'how-to/run-the-watcher-in-the-background',
                'how-to/use-your-own-ai-agent', 'how-to/when-something-doesnt-arrive', 'how-to/update-or-remove-freehand'],
            },
            { label: 'The loop on your cloud', items: ['how-to/step-up-to-the-cloud', 'how-to/install-the-apps-script'] },
          ],
        },
        {
          label: 'Devices',
          items: [
            { label: 'Supernote', items: ['devices/supernote', 'devices/supernote/read-supernote-notebooks', 'devices/supernote/put-an-image-in-a-notebook', 'devices/supernote/set-up-ask-agent'] },
            { label: 'reMarkable (early preview)', items: ['devices/remarkable'] },
          ],
        },
        {
          label: 'Reference',
          items: ['reference/commands', 'reference/skills', 'reference/config', 'reference/paper-yml', 'reference/settings-json', 'reference/page', typeDocSidebarGroup],
        },
        { label: 'Explanation', items: [{ autogenerate: { directory: 'explanation' } }] },
      ],
    }),
  ],
})
