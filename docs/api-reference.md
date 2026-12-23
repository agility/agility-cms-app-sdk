# API Reference

Everything exported from `@agility/app-sdk`.

Before using any of it, read the two rules that apply to **every** method:

> ⚠️ **Outside an app iframe every method silently no-ops.** Each one opens with
> `if (!getAppID()) return`, so a request/reply method returns **`undefined`, not a
> rejected Promise**. `await getContentItem()` yields `undefined` and your app carries on
> with no error.

> ⚠️ **On the wrong surface, a request/reply method resolves with an error string** rather
> than the declared type — success and failure share one channel. Check
> [the availability matrix](surfaces.md#operation-availability-matrix) before calling.

## Contents

- [Hooks](#hooks) — `useAgilityAppSDK`, `useAgilityPreInstall`, `useResizeHeight`
- [Content item](#content-item) — `contentItemMethods`
- [Content list](#content-list) — `contentItemMethods`
- [Pages](#pages) — `pageMethods`
- [Assets](#assets) — `assetsMethods`
- [Modals](#modals)
- [Rich text embeds](#rich-text-embeds)
- [Navigation](#navigation)
- [App shell](#app-shell)
- [User and permissions](#user-and-permissions) — `Permission`, `hasPermission`
- [Configuration](#configuration) — `configMethods`
- [Auth](#auth)
- [Server checks](#server-checks-agilityapp-sdkserver) — `@agility/app-sdk/server`: `verifyInstanceAccess`, `safeFetch`

### Import styles

Root-level methods are named exports. Content, config, asset and page methods are
**namespaced**:

```ts
import {
  useAgilityAppSDK, useResizeHeight,
  contentItemMethods, configMethods, assetsMethods, pageMethods,
  openModal, closeModal, resolveEmbed, setHeight, refresh,
  navigate, getNavigationUrl, setTitle,
  getManagementAPIToken, getAPIKey, getAppInstall,
  Permission, hasPermission,
} from "@agility/app-sdk"

contentItemMethods.setFieldValue({ value: "hello" })
pageMethods.getPageItem()
```

---

## Hooks

### `useAgilityAppSDK`

The one hook every app calls. Performs the `initialize` → `context` handshake on mount.

```ts
const {
  initializing, appInstallContext, instance, locale,
  field, fieldValue, contentItem, contentModel,
  pageItem, modalProps, embed,
  section, report, item, parent, user,
} = useAgilityAppSDK()
```

| Property | Type | Notes |
|---|---|---|
| `initializing` | `boolean` | Render nothing until this is `false`. **Stays `true` forever if the URL has no `?appID=`.** |
| `appInstallContext` | `IAppInstallContext \| null` | `{ appID, configuration }` — your `configValues` as a flat object |
| `instance` | `IInstance \| null` | `{ guid, websiteName }` |
| `locale` | `string \| null` | e.g. `"en-us"` |
| `field` | `IField \| null` | custom-field surface only |
| `fieldValue` | `string` | custom-field surface only; **stays live** via an auto-registered field listener |
| `contentItem` | `IContentItem \| null` | custom field + content item sidebar |
| `contentModel` | `IContentModel \| null` | custom field + content item sidebar |
| `pageItem` | `IPageItem \| null` | The page, on the page sidebar (from 2.4.0; `null` before, see below) |
| `modalProps` | `any` | modal surface only; whatever `openModal({ props })` passed |
| `embed` | `IEmbedContext \| null` | rteToolbar surface only |
| `section` | `ISectionContext \| null` | sections surface only: `{ name }`, plus `panel: true` on a section's navigation panel (2.5.0-beta.1). New in 2.5.0 |
| `report` | `IReportContext \| null` | reports surface only: `{ name, appName }`. New in 2.5.0-beta.1 |
| `item` | `IStackItemContext \| null` | items surface only: `{ name, id }`, `id` always a string. New in 2.5.0 |
| `parent` | `IStackItemContext \| null` | items surface only: the stack entry the item was opened on top of; `null` when it is first on the stack. New in 2.5.0 |
| `user` | `IUser \| null` | every surface, when the host sends it; `null` on older hosts. **For the UI only** — see [User and permissions](#user-and-permissions). New in 2.5.0 |

> **`pageItem` before 2.4.0 was always `null`:** the host sent it in the page-sidebar context, but the hook never
> stored it. Fixed in 2.4.0. On older SDKs, call `getPageItem()`.

The `context` handshake is **one-shot** — the hook unsubscribes after the first reply. Only
`fieldValue` keeps updating afterwards.

### `useAgilityPreInstall`

The install-screen variant. Same handshake with `operationType: "preInstall"`.

```ts
const { initializing, appInstallContext, instance, locale, user } = useAgilityPreInstall()
```

`user` (from 2.5.0) is the signed-in user when the host sends it, as on every other surface.
⚠️ On the install screen opened from the organization's Apps page, `user.permissions` and
`user.teamIDs` are empty; `user.isOrgAdmin` is set from the organization's admin list. See
[Surfaces § The `user` context](surfaces.md#the-user-context).

`instance` and `locale` come from the host's reply to `preInstall` (from **2.5.0-beta.3**).
> ⚠️ Before 2.5.0-beta.3 they were always `null`: declared and returned, never set (the same class of bug as
> `pageItem` above).

Pair it with [`setExtraConfigValues`](#setextraconfigvalues) to finish the install.

### `useResizeHeight`

Convenience wrapper over [`setHeight`](#setheight). Returns a **ref callback** that attaches
a `ResizeObserver` and reports the element's height to the host on every change.

```tsx
const ref = useResizeHeight(20)   // 20px of padding
return <div ref={ref}>...</div>
```

Only useful where `setHeight` is supported — the custom-field and dashboard surfaces.

> ⚠️ The observer is **never disconnected**, and `padding` is not in the callback's
> dependency array, so changing it after first render has no effect. Pass a constant.

---

## Content item

Available on the custom-field and content-item-sidebar surfaces.

### `getContentItem`

```ts
contentItemMethods.getContentItem(): Promise<IContentItem> | undefined
```

The full current content item — `{ contentID, referenceName, values }`. Prefer the hook's
`contentItem` for the initial render and this for a fresh read.

### `setFieldValue`

```ts
contentItemMethods.setFieldValue({ name?: string, value: string }): void
```

Writes a value into the content editor's form. Fire-and-forget — nothing is returned and
nothing confirms the write. Omit `name` on a custom-field surface to write your own field.

### `addFieldListener`

```ts
contentItemMethods.addFieldListener({
  fieldName: string,
  onChange: (fieldValue: any) => void
}): void
```

Fires `onChange` whenever that field changes in the editor, including from other apps.

> ⚠️ **Do not add a listener for your own field on a custom-field surface.**
> `useAgilityAppSDK` already registered one, and this method keys its Subject on
> `${fieldName}-${appID}` — finding an existing one, it `subscribe()`s **again without ever
> unsubscribing**. Your `onChange` then fires twice per edit, three times if you do it
> again. Use the hook's `fieldValue` instead, and reserve this for *other* fields.

### `removeFieldListener`

```ts
contentItemMethods.removeFieldListener({ fieldName: string }): void
```

Unregisters the listener. Note this does not undo a duplicate `subscribe()` from the
caveat above.

### `saveContentItem`

```ts
contentItemMethods.saveContentItem(): void
```

Saves the open content item. **Content-item-sidebar surface only.** Fire-and-forget — it
does not tell you whether the save succeeded or whether validation failed.

### `translate`

```ts
contentItemMethods.translate({
  fields: { name: string, value: string }[],
  sourceLang: string,
  targetLang: string
}): Promise<ITranslateResult> | undefined
```

> 🔴 **Not implemented by any host surface.** No handler exists in the Manager App, and it
> is not a core operation, so this resolves with the string
> `'Operation "translate" is not supported on this surface.'` instead of an
> `ITranslateResult`. **Unusable today.** See
> [Surfaces](surfaces.md#operations-with-no-host-handler).

---

## Content list

Content-list-sidebar surface only.

### `getSelectedItems`

```ts
contentItemMethods.getSelectedItems(): Promise<SelectedItem[]> | undefined
```

The rows the user has checked in the content list. Each `SelectedItem` carries
`contentItemID`, `contentViewID`, `title`, `state`, `userName`, `createdDate`,
`itemContainerID`.

### `addSelectedItemListener` / `removeSelectedItemListener`

```ts
contentItemMethods.addSelectedItemListener({
  onChange: (selectedItems: SelectedItem[]) => void
}): void
contentItemMethods.removeSelectedItemListener(): void
```

Fires whenever the selection changes. Unlike `addFieldListener`, nothing pre-registers
this one, so calling it once is correct.

---

## Pages

### `getPageItem`

```ts
pageMethods.getPageItem(): Promise<IPageItem> | undefined
```

The full current page. **Page-sidebar surface only.** From 2.4.0 the hook's `pageItem` holds the same page at
initialize; call this for a fresh copy, or on older SDKs, where the hook's `pageItem` was always `null`.

---

## Assets

### `selectAssets`

```ts
assetsMethods.selectAssets({
  title: string,
  singleSelectOnly: boolean,
  callback: (assets: IAssetItem[]) => void
}): void
```

Opens Agility's own asset picker and hands back what the user chose. A **core operation —
available on every surface.** The callback is answered against a second, internal
operation id, so it fires when the picker closes, not when the message is received.

---

## Modals

Both modal operations are **core — available on every surface** except the install screen
(see the caveat below).

### `openModal`

```ts
openModal<T>({
  name: string,        // the modal route to load: {appUrl}/modals/{name}
  title: string,       // omit for no built-in title bar
  props?: any,         // arrives as modalProps in the modal's own useAgilityAppSDK()
  callback: (result?: T) => void
}): void
```

Opens another surface of **your own app** in a host-rendered dialog. `callback` receives
whatever the modal passed to `closeModal`.

### `openAlertModal`

```ts
openAlertModal({
  title: string,
  message: string,
  okButtonText: string,
  cancelButtonText: string,
  iconName?: string,       // defaults to ""
  iconColor?: string,      // defaults to ""
  callback: (result: boolean) => void
}): void
```

A simple confirm dialog rendered by the host. `callback` gets `true` for OK.

> ⚠️ **`title` does not currently reach the dialog.** The SDK sends `title`, but the host
> handler destructures `name` off the payload and uses that as the title, so the dialog
> renders with `title: undefined`. Put anything the user must read in `message`. This is a
> cross-repo wire mismatch, not something an app can work around.

> ⚠️ **Neither modal operation works on the install screen.** That surface mounts before a
> loaded app exists, so the host logs `"no app is loaded on this surface"` and returns
> **without replying — your `callback` never fires.**

### `closeModal`

```ts
closeModal(props: any): void
```

Closes the modal you are in and passes `props` to the opener's `callback`.

> ⚠️ **Modal surface only.** It requires `?closeModalID=` on the URL and returns silently
> without it, which is why it appears to do nothing when called from anywhere else.

---

## Rich text embeds

### `resolveEmbed`

```ts
resolveEmbed({
  value?: unknown,     // → data-agility-value (JSON); handed back as embed.value on edit
  innerHTML?: string,  // element embeds with real children: the new children (typed in 2.5.0)
  attributes?: Record<string, string>, // element embeds: the whole set of data-* attributes you own (typed in 2.5.0)
  cancelled?: boolean, // close without touching the document
  insert?: {           // insert: "link" buttons only (2.5.0): an <a> instead of an element
    kind: "link",
    href: string,                       // "/…", "#…", http(s):// or mailto:, ≤ 2048 chars; anything else inserts nothing
    text?: string,                      // link text when nothing was selected; a selection always wins
    attributes?: Record<string, string> // data-[a-z0-9][a-z0-9-]*, title, class, rel, target (_blank | _self); values ≤ 500 chars
  }
}): void
```

Resolves the current rich-text embed and closes the dialog. **rteToolbar surface only** —
like `closeModal` it needs `?closeModalID=` and returns silently without it.

Pass `value` (an element button), `insert` (an `insert: "link"` button, from 2.5.0) or
`cancelled: true`. For a link button the author's selected text arrives as `embed.selectionText`,
and when there is one it becomes the link text. `contentItemID` is still accepted, for apps
built on the 2.3.0 and 2.4.0 betas, but is `@deprecated`: use `value`.
See [Surfaces](surfaces.md#the-rtetoolbar-surface) for the full flow, and
[Insert a link](surfaces.md#6-insert-a-link-instead-of-an-element) for `insert`.

---

## Navigation

Both work on **every surface**. Added in **2.4.0**; against a Manager App without the handler, the promise resolves to the host's error string instead of an `INavigationUrl` (a very old host may never reply). Check `result?.url`: a missing `url` is the signal to fall back to whatever the app did before.

### `navigate`

```ts
navigate({ target: INavigationTarget, openInStack?: boolean }): Promise<INavigationUrl> | undefined
```

Moves the Manager App to another screen, client-side. No reload, no new tab.

```ts
navigate({ target: { type: "contentItem", contentID: 1866 } })
navigate({ target: { type: "newContentItem", containerID: 30 } })
```

A **target is an intent, not a URL**. The host builds the address from the instance and
locale the editor is already in, so an app cannot navigate out of its own instance, and
the CMS's URL grammar stays free to change under apps that pinned an old SDK.

| Target | Opens |
|---|---|
| `{ type: "contentItem", contentID, containerID? }` | an item in the content editor |
| `{ type: "newContentItem", containerID }` | a blank form in that container |
| `{ type: "contentList", containerID }` | a content list |
| `{ type: "page", pageID }` | a page in the Pages section |
| `{ type: "appSection", name }` | one of **your own app's** sections, at its home (2.5.0) |
| `{ type: "appReport", name }` | one of **your own app's** reports, in the Reports section (2.5.0-beta.1). Never stacked |
| `{ type: "appItem", name, id, replace? }` | one of **your own app's** stack items (2.5.0). `id` is 1–128 characters of `A–Z a–z 0–9 . _ ~ -`; any other id gets the host's error string. `replace: true` swaps the top of the stack instead of adding to it |

`appSection`, `appReport` and `appItem` name only the calling app's own sections, reports and items; the host
knows the app from its `appID`. An `appItem` opens on top of the current screen inside a
section with a stack (content, pages, reports, an app section, an app report); anywhere else, or with
`openInStack: false`, it opens inside your app's first section, and an app with no section
gets the host's error string. Against a Manager App without these surfaces, both resolve to
the host's "unsupported" error string. See
[Surfaces § Open an item](surfaces.md#open-an-item).

`openInStack` (default `true`) opens the destination **on top of the current screen**,
keeping it in the breadcrumb — the way the CMS's own nested-content fields behave, so the
editor gets back with one click. Set it `false` for a screen of its own; `contentItem`
then needs `containerID`, since there is no parent screen to resolve it from. Pages always
open in the Pages section.

> ⚠️ **Await it to learn that it *failed*, not that it worked.** Navigating unmounts the
> iframe that asked, so the success reply usually arrives nowhere. The promise settling
> means nothing happened — an unresolvable target, or a host too old to know the
> operation.

> **Unsaved changes survive.** Leaving a dirty content item does not prompt, and does not
> need to: the Manager App caches an item's edits into `sessionStorage` as they are made —
> and into Liveblocks when presence is connected — and reads that cache before the server
> when the editor comes back. Your custom field's value is cached with everything else, so
> navigating away and returning restores it. You do not need to confirm before calling
> this.

### `getNavigationUrl`

```ts
getNavigationUrl({ target: INavigationTarget, openInStack?: boolean }): Promise<INavigationUrl> | undefined
```

The same resolution without going anywhere, so you can render a real `<a href>`. Resolves
`{ url, path }` — `url` **absolute**, which is the one a link needs, and `path` as the
CMS's own router sees it.

```tsx
const [href, setHref] = useState<string | null>(null)
useEffect(() => {
  getNavigationUrl({ target: { type: "contentItem", contentID } })?.then((r) => setHref(r?.url ?? null))
}, [contentID])

return href ? <a href={href} target="_blank" rel="noopener noreferrer">Edit</a> : null
```

Worth preferring wherever a destination is a link rather than an action: an anchor gives
the editor middle-click, ⌘-click, the address on hover and "copy link address", none of
which a button can.

`url` is absolute because it has to be — your app is served from its own origin, so a
relative href inside it would point at your app rather than at the CMS. It is still only
ever an `href`: the CMS is a different origin, so it is not a `fetch` target.

---

## App shell

### `setHeight`

```ts
setHeight({ height: number | string }): void
```

Resizes your iframe. Accepts px or a percentage string. Supported on the **custom-field
and dashboard** surfaces only. Usually easier via [`useResizeHeight`](#useresizeheight).

### `setVisibility`

```ts
setVisibility({ fieldName: string, visibility: boolean }): void
```

Shows or hides another field in the content form. `fieldName` is case-insensitive.
**Custom-field surface only.**

### `setFocus`

```ts
setFocus({ isFocused: boolean }): void
```

Tells the host your field gained or lost focus, which drives the editor's field-presence
UI. **Custom-field surface only.** Call it from your input's `onFocus`/`onBlur`.

### `setTitle`

```ts
setTitle({ title: string }): void
```

Sets the title the Manager App shows for your screen. **Sections, items and reports surfaces.** On a
stack item it replaces the header above your app and the item's breadcrumb; on a section's
home screen, the section header; on a report, the report's heading and its breadcrumb. It does **not** change the browser's document title.
Until you call it, the host shows the manifest `label`, or the `name` when there is no
label; the id is never shown. Plain text, trimmed; a stack item's title is cut at 200
characters. Fire-and-forget, new in **2.5.0**: a Manager App without the handler ignores
it.

### `refresh`

```ts
refresh(): void
```

Asks the host to reload the surrounding view. Supported on the **page-sidebar and
content-list-sidebar** surfaces.

### `getAppInstall`

```ts
getAppInstall(): Promise<IAppInstallInfo> | null
```

The full install record — `{ appInstall, appConfiguration }` — including config values with
their labels, types and `isHiddenSetting` flags. **Dashboard surfaces only.** For just the
values, the hook's `appInstallContext.configuration` is simpler and works everywhere.

---

## User and permissions

New in **2.5.0**. The hook's `user` holds the signed-in user on every surface, when the
Manager App sends it.

> 🔴 **For the UI only.** Use `user` and `hasPermission` to show or hide things. Your app's
> own server must re-verify every request from the Management API token, never from these
> values: they cross an unauthenticated `postMessage` channel, and the user can change
> anything in their own iframe.

### `IUser`

```ts
interface IUser {
  userID: number
  emailAddress: string
  fullName: string
  isOrgAdmin: boolean
  permissions: number[]   // Permission IDs held in this instance; 7 = FullControl
  teamIDs: number[]
}
```

### `Permission`

```ts
enum Permission {
  Deny = 0, Read = 1, Contribute = 2, Edit = 3, Approve = 4, Publish = 5, Manage = 6,
  FullControl = 7, Delete = 8, Develop = 9, Moderate = 10, ManageUGC = 11, ReadUGC = 12,
  ReadEcommerce = 13, EditEcommerce = 14, ManageEcommerce = 15, CallCenter = 16,
  ReportViewer = 17
}
```

The permission IDs in `IUser.permissions`, the same ones the Manager App uses and the ones a
section's manifest `permissions` takes. `FullControl` grants every other permission.

### `hasPermission`

```ts
hasPermission(user: IUser | null | undefined, ids: number[]): boolean
```

`true` when the user holds **any** of `ids`, with `FullControl` always passing: the Manager
App's own rule. `false` when there is no user (an older host, or before the context
arrives) and when `ids` is empty.

```ts
const { user } = useAgilityAppSDK()
const canPublish = hasPermission(user, [Permission.Publish, Permission.Manage])
```

---

## Configuration

### `updateConfigurationValue`

```ts
configMethods.updateConfigurationValue({
  name: string, value: string
}): Promise<IAppConfigValue> | undefined
```

Persists one of your declared `configValues` back to Agility. **Dashboard surfaces only**
— typically to store an OAuth token after a connect flow.

### `setExtraConfigValues`

```ts
setExtraConfigValues(configuration: IConfig[]): Promise<IConfig[]> | undefined
```

Hands extra config values back to the install flow, and signals that your install screen
is done. **Install screen only.** `IConfig` is `{ Label, Name, Type, Value }` —
note the capitalised keys, unlike `IAppConfigValue`.

### `persistData`

```ts
configMethods.persistData({
  key: string, value: string
}): Promise<IAppDataPersistValue> | void
```

> 🔴 **Not implemented by any host surface.** Like `translate`, this resolves with an
> error string. **Unusable today.**

---

## Auth

Both operations are **core — available on every surface.** The SDK holds no credentials of
its own; the host mints these on request.

> ⚠️ Both credentials cross the iframe boundary over an unauthenticated `postMessage`
> channel. Fetch them per operation rather than caching them, and keep your app's own
> secrets on your server rather than in the iframe. See
> [Architecture § Trust model](architecture.md#trust-model).

### `getManagementAPIToken`

```ts
getManagementAPIToken(): Promise<string> | undefined
```

A Management API bearer token minted **on behalf of the signed-in user** — your app
inherits that user's permissions, not a service principal's. Feed it to
[`@agility/management-sdk`](https://github.com/agility/agility-cms-management-sdk-typescript):

```ts
import { ApiClient, Options } from "@agility/management-sdk"

const token = await getManagementAPIToken()
const options = new Options()
options.token = token
const client = new ApiClient(options)
```

Tokens are short-lived — fetch one per operation rather than caching it.

> 🔴 **If you send this token to your own server,** the server must check that it opens the
> instance it names, at a Management API host the server derives from the guid. A valid token
> alone doesn't mean the caller has access to that instance. See
> [Securing your app's server](security.md).

### `getAPIKey`

```ts
getAPIKey({
  apiType: "preview" | "fetch",
  fullKey?: boolean
}): Promise<IAPIKey | null> | undefined
```

The instance's first **enabled** `preview` or `fetch` API key, or `null` if there is none.

- default — key metadata only (`Name`, `Type`, `Enabled`, …)
- `fullKey: true` — additionally resolves the usable secret onto `APIKey`, formatted
  `Name.secret`, which is what the Fetch API expects

```ts
const key = await getAPIKey({ apiType: "fetch", fullKey: true })
const apiKey = key?.APIKey    // "MyKey.abc123..."
```

## Server checks (`@agility/app-sdk/server`)

For your app's own server, not the iframe. Node.js runtime only (not the Edge runtime). It
imports nothing from React or the browser entry, and the browser entry imports nothing from it.
Why and how to use it: [Securing your app's server](security.md).

```ts
import { verifyRequestAccess, accessDeniedResponse, safeFetch } from "@agility/app-sdk/server"
```

### `verifyInstanceAccess`

```ts
verifyInstanceAccess({
  guid: unknown,          // instance.guid, as the iframe got it
  token: unknown,         // the Management API token, without "Bearer "
  fetch?: typeof fetch,   // default: the global fetch
  timeoutMs?: number,     // default 10000
  signal?: AbortSignal
}): Promise<
  | { ok: true, guid: string, host: string, baseUrl: string }
  | { ok: false, status: 400 | 401 | 403 | 502, reason: string }
>
```

Checks the token against `GET https://<host>/api/v1/instance/<guid>/locales`, with the host
from the guid. Never throws.

| Result | When |
|---|---|
| `ok: true` | The Management API answered 2xx. `guid` is lower-cased; use it, and `baseUrl` for the Management SDK, from here on. |
| `400` | Missing or malformed guid or token (no request is made). A guid is `<letters and digits>-<d, u, us2, c, e or a>`; upper case is accepted, whitespace, extra dashes and path characters are not. A token must be a single RFC 6750 bearer token. |
| `401` | The Management API answered 401. |
| `403` | It answered 403 or 404: the token doesn't open this instance. |
| `502` | Timeout, network error, a redirect (never followed) or any other answer. |

`reason` is a short message that is safe to return; it never contains the token.

### `verifyRequestAccess` and `readAccessCredentials`

```ts
readAccessCredentials(request): { guid: string | null, token: string | null }
verifyRequestAccess(request, { guid?, fetch?, timeoutMs?, signal? }): Promise<InstanceAccessResult>
```

`request` is a standard `Request` or a Node / Next.js Pages Router request. The token comes
from `Authorization: Bearer <token>`, the guid from the `X-Agility-Guid` header
(`INSTANCE_GUID_HEADER`), or from `options.guid` when your route carries it. Never from the
query string or the body. A repeated header counts as missing.

### `accessDeniedResponse`

```ts
accessDeniedResponse(denied): Response
```

`{ "error": reason }` with the result's status, `Cache-Control: private, no-store`, and
`WWW-Authenticate: Bearer` on a 401.

### `managementApiHostForGuid`

```ts
managementApiHostForGuid(guid: unknown): string | null
```

`"mgmt-ca.aglty.io"` for `"…-c"`, and so on (`MANAGEMENT_API_HOSTS`); `null` for anything
else, never a default host. `normalizeInstanceGuid(guid)` returns the canonical guid or `null`.

### `safeFetch`

```ts
safeFetch(url: string | URL, {
  method?, headers?, body?,  // body: string | Uint8Array | ArrayBuffer | URLSearchParams
  signal?: AbortSignal,
  timeoutMs?: number,        // the whole request, redirects and body included; default 10000
  maxBytes?: number,         // decoded body; default 10 MiB
  maxRedirects?: number,     // default 5, at most 20; 0 refuses any redirect
  lookup?: (hostname) => Promise<{ address, family }[]>  // default: the system resolver
}): Promise<Response>
```

`fetch` for a URL your server didn't choose. Returns a standard `Response` (its `url` is the
final URL) for any status, or throws `SafeFetchError` with a `code`: `invalid_url`,
`unsupported_scheme`, `credentials_in_url`, `blocked_host`, `blocked_port`, `dns_failed`, `invalid_request`,
`too_many_redirects`, `too_large`, `timeout`, `aborted`, `network_error`, `invalid_response`.

On every hop it allows only `http`/`https`, refuses credentials in the URL and `localhost`
names and the ports fetch refuses (25, 22, 6667 and others), and refuses the host if any of its addresses isn't public (`isPublicAddress`). It
connects only to the addresses it checked. Redirects are followed one at a time: 303 (and
301/302 after a POST) become a GET without a body, and `Authorization` and `Cookie` are
dropped when the origin changes. A `Host` header you pass is ignored. Bodies compressed with
gzip, deflate or br are decoded, and `maxBytes` counts the decoded size.

### `isPublicAddress`

```ts
isPublicAddress(address: string): boolean
```

True only for a public unicast IP address. IPv6 must be global unicast (`2000::/3`) outside
Teredo, 6to4 and documentation ranges, so IPv4-mapped and NAT64 addresses are refused.

