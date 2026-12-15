# Shared web components

Member web and admin consume these MUI adapters as TypeScript source. Both apps re-export the [primitives](src/primitives.tsx) through their local `components/ui/primitives` modules. Keep application rules, routes and requests in the consuming app. Native screens use [Paper components](../../mobile/src/components.tsx) with the same [design tokens](../ui-tokens/README.md).

## Using the components

- [Card](src/Card.tsx) supports `record`, `summary`, `action` and `review` variants. Use `as` to select a div, article or section.
- [Button](src/Button.tsx) defaults to submit. Inside a form set `type="button"` for other actions. Use the app’s `LinkButton` for Next.js navigation and `ActionControl` for custom button layouts.
- [Field](src/Field.tsx) associates labels, hints and errors with `TextInput`, `TextArea`, `SelectInput` or a direct input, including file inputs. Keep refs and test IDs on the interactive control.
- Import `Dialog` from `@illamhelp/ui-web/dialog` and `DataTable` from `@illamhelp/ui-web/data-table` using named exports. The table uses TanStack pagination over supplied rows and renders compact cards at narrow widths. The caller handles server continuation.
- The [theme](src/theme.tsx) and CSS share `data-theme`. [Member web](../../web/src/components/MuiRouteProvider.tsx) syncs MUI with the local `illamhelp.theme.preference` setting. [Admin](../../admin/src/app/layout.tsx) follows the system. Reuse these providers so controls and layout share the same appearance.

## Check changes

Run from the repository root after [workspace setup](../../README.md).

```bash
corepack pnpm --filter @illamhelp/ui-web lint
corepack pnpm --filter @illamhelp/web typecheck
corepack pnpm --filter @illamhelp/admin typecheck
corepack pnpm --filter @illamhelp/web test
```

Both consumers typecheck shared source. The web package includes [adapter tests](../../web/src/components/ui/primitives.test.tsx). For cross-browser display checks, build both applications and follow the [Playwright guide](../../tests/playwright/README.md).
