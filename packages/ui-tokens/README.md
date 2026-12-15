# IllamHelp design tokens

Edit [tokens.json](tokens.json) for light and dark colors, spacing, radii, typography and motion. The [generator](generate-css.mjs) derives [web.css](web.css), including color aliases, system appearance rules and explicit `data-theme` overrides.

Run from the repository root and include both the source and generated CSS in the change.

```bash
corepack pnpm --filter @illamhelp/ui-tokens generate
corepack pnpm --filter @illamhelp/ui-tokens test
```

The test compares the committed stylesheet with freshly generated output in memory. It leaves files unchanged.

Both web applications import `@illamhelp/ui-tokens/web.css` from their global stylesheet. The [MUI theme](../ui-web/src/theme.tsx) and [mobile theme](../../mobile/src/theme.ts) read JSON directly. Check each affected surface in both themes using the [UI standard](../../docs/UI_STANDARD.md#release-validation).
