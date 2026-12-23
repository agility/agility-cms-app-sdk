# Agility CMS App SDK

[![npm version](https://img.shields.io/npm/v/@agility/app-sdk.svg)](https://www.npmjs.com/package/@agility/app-sdk)
[![license](https://img.shields.io/npm/l/@agility/app-sdk.svg)](LICENSE)

**Build your own UI inside Agility CMS.**

`@agility/app-sdk` lets you drop a React app straight into the Agility CMS interface — as a
custom field, a sidebar, a dashboard, a modal, or a button in the rich text editor. Your app
runs on your own infrastructure and talks to the CMS through a small, typed API.

```tsx
import { useAgilityAppSDK, contentItemMethods } from "@agility/app-sdk"

export default function StarRating() {
  const { initializing, fieldValue } = useAgilityAppSDK()
  if (initializing) return null

  return (
    <div>
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} onClick={() => contentItemMethods.setFieldValue({ value: `${n}` })}>
          {n <= Number(fieldValue) ? "★" : "☆"}
        </button>
      ))}
    </div>
  )
}
```

That's a working custom field. The content editor sees stars; Agility stores the value like
any other field.

## Why apps

Agility's content model covers the general case. Apps cover *your* case — the field type,
the integration, or the workflow shortcut your editors actually need.

- **Ship on your own stack and schedule.** Your app is your app: your repo, your framework,
  your deploys. No Agility release is in your way.
- **Only build the surfaces you want.** One custom field is a complete, publishable app.
- **The editor never leaves the CMS.** No tab-switching, no copy-pasting IDs between tools.
- **Real CMS access when you need it.** Ask the host for a Management API token, scoped to
  the signed-in user's own permissions, and use the
  [Management SDK](https://github.com/agility/agility-cms-management-sdk-typescript).
- **Private or public.** Keep an app to your own organization, or list it on the
  [Agility App Marketplace](https://agilitycms.com/integrations).

## What you can build

| Surface | Where it appears | Typical use |
|---|---|---|
| **Custom field** | inside the content form | a colour picker, a product selector, a map input |
| **Content item sidebar** | beside an open content item | SEO scoring, translation, approvals |
| **Content list sidebar** | beside a content list | bulk actions over the selected rows |
| **Page sidebar** | beside a page | preview links, analytics for that URL |
| **Dashboards** | Home, Content and Pages sections | analytics, team to-dos, shortcuts |
| **Modal** | a dialog over any surface | a picker or wizard launched from your own app |
| **RTE toolbar** | the rich text editor toolbar | custom embeds — callouts, flip cards, charts — or plain links |
| **Section** | its own entry in the main navigation, full-pane | a file library, a dashboard of your own, an admin screen |
| **Report** | an entry in the Reports section, under a group heading you choose (your app's name by default), full-pane | usage, audit or sync reports about your app's data |
| **Stack item** | on the item stack, with its own breadcrumb and back button | one folder or record, opened from your section or on top of a content item |
| **Install screen** | during installation | OAuth connect, account pickers |

## Installation

```bash
npm install @agility/app-sdk
# or
yarn add @agility/app-sdk
```

React 18 and `react-dom` 18 are **peer dependencies** — your app supplies them.

Most apps also want the Management SDK, for reads and writes beyond the current item:

```bash
npm install @agility/management-sdk
```

## How it works

Your app is a normal web app that you host. Agility loads it in an `<iframe>` and the two
sides talk over `postMessage`; this SDK is the client end of that conversation.

```
┌──────────── Agility Manager App ────────────┐
│                                             │
│   ┌────── your app (iframe) ──────┐          │
│   │  useAgilityAppSDK()  ──init──►│          │
│   │                      ◄─context│          │
│   │  getContentItem()    ──req───►│          │
│   │                      ◄─reply──│          │
│   └───────────────────────────────┘          │
└─────────────────────────────────────────────┘
```

Three consequences worth knowing up front:

1. **Nothing works outside the iframe.** Every method needs the `?appID=` that Agility puts
   on the URL. Opened directly in a browser tab, the SDK stays inert by design. It also
   talks to Content Manager only: see [Host origins](#host-origins).
2. **Each surface is a route.** A custom field named `product` must be served at
   `/fields/product`; a modal named `picker` at `/modals/picker`. See the
   [route table](docs/surfaces.md#surface--iframe-route).
3. **Not every method works on every surface.** `saveContentItem()` means nothing on a
   dashboard. The [availability matrix](docs/surfaces.md#operation-availability-matrix) is
   the fastest way to avoid the most common bug in app development.

## Quick start

### 1. Declare what your app provides

Serve a manifest at **`{yourAppUrl}/.well-known/agility-app.json`**. Include only the
surfaces you implement, and make sure CORS allows Agility to fetch it: send
`Access-Control-Allow-Origin` (`*`, or the Manager App's origin, `https://app.agilitycms.com`).

Your app can be private. The Manager App loads the manifest and every surface in the
editor's browser, so the app only has to be reachable from there: behind an IP allowlist,
a VPN, or on `localhost` while you develop. If the browser can't load the manifest (no
CORS header, for example), Agility's servers try instead, which works only when the app is
publicly reachable over https.

```jsonc
{
  "name": "Star Rating",
  "version": "1.0.0",
  "__sdkVersion": "2.0.0",
  "configValues": [],
  "capabilities": {
    "fields": [
      { "name": "star-rating", "label": "Star Rating", "description": "Rate from 1 to 5." }
    ]
  }
}
```

### 2. Serve a route for each surface

With Next.js App Router, the manifest above needs one page:

```
app/fields/star-rating/page.tsx
```

### 3. Call the hook

```tsx
"use client"
import { useAgilityAppSDK } from "@agility/app-sdk"

export default function Page() {
  const { initializing, field, fieldValue, contentItem } = useAgilityAppSDK()
  if (initializing) return null            // always wait for this
  return <div>{field?.label}: {fieldValue}</div>
}
```

### 4. Register and install

Register the app against your Agility **organization**, pointing it at your public base
URL, then install it on an instance. See
[Creating Apps for Agility](https://agilitycms.com/docs/apps/creating-apps-for-agility) for
the registration walkthrough.

## Light and dark mode

From 2.6.0 the Manager App tells your app its look: `theme` from `useAgilityAppSDK()` is
`{ colours, primary, mode }`, and it updates while the app is open when the user switches between light and dark.

The hook applies it to your page for you (`data-mode="dark"`, `data-primary`, `data-theme` and `color-scheme` on
`<html>`), so an app built with **Plenum 2.8+** follows dark mode with no code. Two things to check in your app:

- **Let the host's surface show through.** Don't give `html` or `body` a fixed white background. Plenum sets the
  page colour for each mode.
- **Colours you set by hand** (a hex value, an inline style) don't change. Use Plenum's colour classes, or the
  `dark:` variant for a dark-mode value.

To handle it yourself, call `useAgilityAppSDK({ applyTheme: false })` and use `theme`, or `applyAgilityTheme(theme)`.
Until the Manager App sends a theme (an older Manager App, or the app opened outside Agility), the hook leaves those
attributes alone, so an app's own `data-theme` or dark mode keeps working. The attributes stay when the hook
unmounts. An app on an older SDK stays light: in dark mode the Manager App shows it in a light card.

## Host origins

The SDK talks only to the page that frames your app, and only when that page is Agility
Content Manager (`https://app.agilitycms.com`, or one of Agility's own pre-release builds).
Every message it sends is addressed to that origin, and it ignores any message that doesn't
come from that window and origin. Framed by any other page, it sends nothing and logs one
console warning.

You don't configure anything for this. Developing your app on `localhost` inside
`app.agilitycms.com` works as before: it's the origin of the page doing the framing that
counts, not your app's.

If Content Manager itself runs on another origin (a preview build, or a local build on a
different port), allow that origin once, before your app mounts:

```ts
import { setAllowedHostOrigins } from "@agility/app-sdk"

setAllowedHostOrigins(["https://manager-preview.example.com"])
```

Pass a fixed list from your own code. Don't build it from the URL or from anything else a
visitor controls. See the [API reference](docs/api-reference.md#setallowedhostorigins).

## Documentation

| Guide | What's in it |
|---|---|
| [**Surfaces**](docs/surfaces.md) | Every surface, its route, its context, and the operation availability matrix |
| [**API Reference**](docs/api-reference.md) | Every hook, method and type |
| [**Architecture**](docs/architecture.md) | The protocol, the correlation mechanism, and the trust model |
| [**Security**](docs/security.md) | What your app's own server must check: instance access, outside URLs, OAuth, secrets |
| [**Troubleshooting**](docs/troubleshooting.md) | Symptom-first fixes for the failure modes apps actually hit |
| [**Contributing**](CONTRIBUTING.md) | Adding an operation, and the release process |

Official product docs: [agilitycms.com/docs/apps](https://agilitycms.com/docs/apps)

## Example apps

The best way to learn the SDK is to read a working app:

- [**Google Analytics**](https://github.com/agility/agility-cms-app-google-analytics) — a
  dashboard app using OAuth to pull Analytics data
- [**Google Translate**](https://github.com/agility/agility-cms-app-google-translate) — a
  sidebar app that translates and detects the language of the current content item
- [**BigCommerce**](https://github.com/agility/agility-cms-app-bigcommerce) — a custom
  field that selects a product, including a modal with a searchable product list

## Local Development

To develop this SDK and test it in another project:

### Step 1: Clone and install

```bash
git clone https://github.com/agility/agility-cms-app-sdk.git
cd agility-cms-app-sdk
yarn install
```

### Step 2: Build

```bash
yarn build
```

Cleans, compiles and bundles into `dist/`.

### Step 3: Link

```bash
cd agility-cms-app-sdk
yarn link
```

Then in your project:

```bash
cd your-project
yarn link "@agility/app-sdk"
```

### Step 4: Watch for changes

```bash
cd agility-cms-app-sdk
yarn watch
```

### Avoiding duplicate React

React is a peer dependency and is never bundled, so your project supplies it. Linking can
still sidestep that and load React twice, which breaks hooks with
`Invalid hook call`. With Next.js, force a single copy in `next.config.js`:

```js
webpack: (config) => {
	config.resolve.alias = {
		...config.resolve.alias,
		react: path.resolve(__dirname, "node_modules/react"),
		"react-dom": path.resolve(__dirname, "node_modules/react-dom")
	}
	return config
},
```

As long as your project provides a compatible React version, nothing else is needed.

### Unlinking

```bash
cd your-project && yarn unlink "@agility/app-sdk"
cd agility-cms-app-sdk && yarn unlink
```

## Support

- **Issues:** [github.com/agility/agility-cms-app-sdk/issues](https://github.com/agility/agility-cms-app-sdk/issues)
- **Community:** [Agility CMS Slack](https://agilitycms-community.slack.com/join/shared_invite/enQtNzI2NDc3MzU4Njc2LWI2OTNjZTI3ZGY1NWRiNTYzNmEyNmI0MGZlZTRkYzI3NmRjNzkxYmI5YTZjNTg2ZTk4NGUzNjg5NzY3OWViZGI)
- **Support:** [help.agilitycms.com](https://help.agilitycms.com/hc/en-us/requests/new)
- **Docs:** [agilitycms.com/docs](https://agilitycms.com/docs)

## License

[MIT](LICENSE)
