# Securing your app's server

If your app has a backend (API routes, functions, a database), anyone on the internet can
call it, not only your iframe. This page covers what that backend should check. For what the
SDK itself does and doesn't guarantee, see [Trust model](architecture.md#trust-model).

## Check every request that acts on an instance

Your iframe sends the token from
[`getManagementAPIToken()`](api-reference.md#getmanagementapitoken) and the instance guid.
Before your server reads or writes anything for that instance:

1. **Work out the Management API host yourself, from the guid.** The suffix names the
   region: `-d` dev, `-u` US, `-us2` US 2, `-c` Canada, `-e` Europe, `-a` Australia. Refuse
   anything else. Never take the host from the request: whoever chooses the host chooses the
   answer to "is this caller allowed?". The same goes for the Management SDK's `options.baseUrl`.
2. **Check that the token opens this instance.** A valid token only proves the caller has an
   Agility account. Instance guids aren't secret, so call an endpoint scoped to the instance.
3. **Use only the checked values from then on**, including in storage keys.

`@agility/app-sdk/server` does all three. Send the token as `Authorization: Bearer <token>`
and the guid as `X-Agility-Guid` from the iframe:

```ts
// In the iframe
const token = await getManagementAPIToken()
await fetch("/api/report", {
	headers: { Authorization: `Bearer ${token}`, "X-Agility-Guid": instance.guid }
})
```

Then check them first in every route:

```ts
// app/api/report/route.ts (Next.js App Router, Node.js runtime)
import { verifyRequestAccess, accessDeniedResponse } from "@agility/app-sdk/server"

export async function GET(request: Request) {
	const access = await verifyRequestAccess(request)
	if (!access.ok) return accessDeniedResponse(access) // 400, 401, 403 or 502

	// From here on use access.guid and access.baseUrl, never the raw request values.
	return Response.json({ guid: access.guid }, { headers: { "Cache-Control": "private, no-store" } })
}
```

In the Pages Router, or when the guid is in your route's path, call `verifyInstanceAccess`
yourself:

```ts
// pages/api/[guid]/report.ts
import type { NextApiRequest, NextApiResponse } from "next"
import { readAccessCredentials, verifyInstanceAccess } from "@agility/app-sdk/server"

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
	const { token } = readAccessCredentials(req)
	const access = await verifyInstanceAccess({ guid: req.query.guid, token })
	if (!access.ok) return res.status(access.status).json({ error: access.reason })
	// ...
}
```

`verifyInstanceAccess` asks `GET https://<host>/api/v1/instance/<guid>/locales` with the token,
where the host comes only from the guid. Only a 2xx answer grants access. It never throws and
fails closed: a malformed guid or token is a 400 before any request, a 401 or 403 from the
Management API passes through (a 404 counts as 403), and a timeout, network error, redirect or
any other answer is a 502. It follows no redirects, caches nothing and logs nothing. See the
[server API reference](api-reference.md#server-checks-agilityapp-sdkserver).

It proves access to the instance, not a role. If an action is for admins only, check the user's
permissions on the server too; [`hasPermission`](api-reference.md#haspermission) in the iframe is
for the UI only.

When a route takes a record ID, also check that the record belongs to the verified guid.

## Fetching URLs you didn't choose

Preview URLs, image URLs, sitemaps, store URLs and connection strings can all name a host
the caller picked. If your server fetches them, it can be made to request internal addresses
or act as an open proxy.

- Verify the caller first.
- If the service has known hosts, allow only those. Match the whole host name, or a suffix
  that starts with a dot. This includes a region or account name you put into a host name.
- Otherwise use `safeFetch` from `@agility/app-sdk/server` instead of `fetch`. It allows only
  `http` and `https` with no credentials in the URL, refuses `localhost` names, resolves the
  host and refuses it if **any** address is private, loopback, link-local (cloud metadata),
  shared or reserved, in IPv4 and IPv6 (IPv4-mapped and NAT64 forms included). It follows
  redirects itself and repeats the whole check on every hop, connects only to the addresses
  it checked (so a DNS answer that changes in between can't move it), and caps time and size.
- Limit content type yourself, and return a generic error rather than the upstream one.

```ts
import { safeFetch, SafeFetchError } from "@agility/app-sdk/server"

try {
	const response = await safeFetch(previewUrl, { timeoutMs: 8000, maxBytes: 2 * 1024 * 1024 })
	// response.url is the final URL, after redirects
} catch (error) {
	if (error instanceof SafeFetchError) return Response.json({ error: "That URL can't be loaded." }, { status: 400 })
	throw error
}
```

`safeFetch` refuses local addresses in development too. If your server can also reach a private
network through a proxy, block private ranges at the network level as well.

## OAuth

- **Allow only exact `redirect_uri` values** you have listed. Check before you start the flow
  and again before you send anyone back. Never send a code or token to an address taken from
  the query string or from `state` without that check.
- **Make `state` random, single use, and tied to the browser that started the flow**, for
  example with a secure, `HttpOnly` cookie. Signing `state` doesn't do that by itself.
- Use PKCE where the provider supports it.
- When you use `postMessage` to return a result, name the exact target origin, not `"*"`.

## Secrets and shared state

- **No secrets in URLs, logs or source.** Send tokens and client secrets in a header or a POST
  body. Don't log request bodies, sessions or token responses. If a secret is ever committed,
  revoke it: deleting the line leaves it in the git history.
- **Don't lend your own credentials to anonymous callers.** A route that uses a key your server
  holds needs the instance check, with no fallback to the server's key when the caller sends none.
- **Keep caches per customer.** A cache at module level is shared by every request that server
  handles. Put the verified guid, and a hash of the credential used, in the key, or create the
  cache per request. Send `Cache-Control: private, no-store` on responses that depend on a token.
- **Escape anything you put in HTML**, including values inside an inline `<script>`.
  `JSON.stringify` doesn't escape `</script>`.

## Checklist

- [ ] Every route that touches an instance verifies the token against the guid first (`verifyInstanceAccess`)
- [ ] No Management API host, or `baseUrl`, comes from a request
- [ ] Records are checked against the verified guid
- [ ] Every fetch of an outside URL is checked, on every redirect (`safeFetch`)
- [ ] OAuth redirects are on an exact list, and `state` is tied to the browser
- [ ] No secrets in URLs, logs or source
- [ ] No server-held key is usable without the instance check
- [ ] No cache is shared between customers
- [ ] Tests cover a made-up host, a valid token for a different instance, and a redirect to a private address
