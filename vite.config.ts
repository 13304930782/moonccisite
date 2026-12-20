import { compactI18nKeys } from './scripts/compact-i18n-keys.mjs'
import { licenseNotices } from './scripts/license-notices.mjs'
import { compactSyntax } from './scripts/compact-syntax.mjs'
import { compactGrokGeometryPlugin } from './scripts/compact-grok-geometry.mjs'
import { compactRe2UnicodePlugin } from './scripts/compact-re2-unicode.mjs'
import { defineConfig } from 'vite'
import path from 'path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'



function figmaAssetResolver() {
  return {
    name: 'figma-asset-resolver',
    resolveId(id) {
      if (id.startsWith('figma:asset/')) {
        const filename = id.replace('figma:asset/', '')
        return path.resolve(__dirname, 'src/assets', filename)
      }
    },
  }
}

export default defineConfig({
  plugins: [
    compactI18nKeys(),
    licenseNotices(),
    compactSyntax(),
    compactGrokGeometryPlugin(),
    compactRe2UnicodePlugin(),
    { name: 'editor-extension-entries', enforce: 'pre', resolveId(id) {
      if (id === '@tiptap/extensions') return path.resolve(__dirname, 'src/app/lib/tiptapExtensions.ts');
    } },
    { name: 'router-production', apply: 'build', enforce: 'pre', resolveId(id) {
      if(id==='react-router') return path.resolve(__dirname,'node_modules/react-router/dist/production/index.mjs');
      if(id==='react-router/dom') return path.resolve(__dirname,'node_modules/react-router/dist/production/dom-export.mjs');
    } },

    figmaAssetResolver(),
    // The React and Tailwind plugins are both required for Make, even if
    // Tailwind is not being actively used – do not remove them
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      // Alias @ to the src directory
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    // Keep native optional chaining on Chromium versions with the spread-call fix.
    target: ['es2020', 'edge91', 'chrome91', 'firefox78', 'safari14'],
    minify: 'terser',
    terserOptions: { maxWorkers: 4, ecma: 2020, module: true, format: { comments: /^! Third-party notices: \/THIRD_PARTY_LICENSES\.txt $/ }, compress: { passes: 8, ecma: 2020 } },
    manifest: 'asset-manifest.json',
    rollupOptions: {
      output: {
        // Preload tables and imports repeat these URLs. Keep names only where
        // browser checks and the companion packer identify chunks by name.
        chunkFileNames: chunk => /^(Admin|admin-management$|LanguageMenu$|RoutePages$|WeatherCompanion$)/.test(chunk.name)
          ? 'assets/[name]-[hash].js' : 'assets/[hash].js',
        // Merge tiny shared fragments; preserve lazy route and editor boundaries.
        experimentalMinChunkSize: 5000,
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          // Share lazy-route icons without pulling their SVGs into the initial entry.
          if (/[\\/]node_modules[\\/]lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/](?:arrow-left|arrow-right|arrow-up|arrow-up-right|bell|bookmark|calendar-clock|chart-column|chevron-left|chevron-right|circle-check|cloud-sun|copy|ellipsis|eye|eye-off|file-text|history|image|inbox|key-round|library|lock|mail|message-circle|pen-line|plus|refresh-cw|send|settings|shield-check|trash-2|triangle-alert|user-round|users|zap)\.js$/.test(id)) return 'route-icons';
          if (/[\\/]src[\\/]app[\\/]pages[\\/](?:Admin(?:Posts|Content|SiteSettings|Electricity|Media|MailSettings|MailboxRequests|Comments|Series|Seo|UserSettings|LoginSettings|EditorApplications|Analytics|SendMail|BannedWords|Runtime|NodeMonitor|AiSettings|Taxonomy|Page)|Operations)Page\.tsx$/.test(id)) return 'admin-management';
          // Preserve account-route boundaries when merging small shared chunks.
          if (/[\\/]src[\\/]app[\\/]pages[\\/](?:CompleteRegistrationPage|EditorApplyPage)\.tsx$/.test(id)) return 'account-routes';
            // Keep non-rendering locale effects lazy instead of merging them into the entry.
            if (/[\\/]src[\\/]app[\\/](components[\\/](?:LocaleEffects|PageAnalytics)\.tsx|lib[\\/]nativeValidation\.ts)$/.test(id)) return 'site-effects';
          if (id.includes('/node_modules/re2js/') || id.includes('\\node_modules\\re2js\\')) return 'editor-search-engine';
          if (/[\\/]node_modules[\\/](prosemirror-[^\\/]+|orderedmap|rope-sequence|w3c-keyname)[\\/]/.test(id)) return 'editor-engine';
        },
      },
    },
  },


  // File types to support raw imports. Never add .css, .tsx, or .ts files to this.
  server: { host: '127.0.0.1', proxy: { '/api': 'http://127.0.0.1:3001' } },
  assetsInclude: ['**/*.svg', '**/*.csv'],
})
