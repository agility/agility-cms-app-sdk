# Securing your app's server

If your app has a backend (API routes, functions, a database), anyone on the internet can
call it, not only your iframe. This page covers what that backend should check. For what the
SDK itself does and doesn't guarantee, see [Trust model](architecture.md#trust-model).

## Check every request that acts on an instance

Your iframe sends the token from
[`getManagementAPIToken()`](api-reference.md#getmanagementapitoken) and the instance guid.
Before your server reads or writes anything for that instance:

1. **Work out the Management API host yourself.** Derive it from the guid, as
   [`@agility/management-sdk`](https://github.com/agility/agility-cms-management-sdk-typescript)
   does, or pick it from a fixed list. Never take the host from the request: whoever chooses
   the host chooses the answer to "is this caller allowed?". The same goes for the SDK's
   `options.baseUrl`.
2. **Check that the token opens this instance.** A valid token only proves the caller has an
   Agility account. Instance guids aren't secret, so call an endpoint scoped to the instance.
3. **Use only the checked values from then on**, including in storage keys.

```ts
// Server only.
const DEFAULT_HOST = "https://mgmt.aglty.io"
const REGIONAL_HOSTS = new Map([
	["us2", "https://mgmt-usa2.aglty.io"],
	["c", "https://mgmt-ca.aglty.io"],
	["e", "https://mgmt-eu.aglty.io"],
	["a", "https://mgmt-aus.aglty.io"]
])

export async function verifyInstance(token: unknown, guid: unknown) {
	if (typeof token !== "string" || !token) throw new Error("Missing token")
	if (typeof guid !== "string" || !/^[a-z0-9-]{4,40}$/i.test(guid)) throw new Error("Invalid guid")

	const instance = guid.toLowerCase()
	// The part after the dash is the region: "1a2b3c4d-c" is in Canada.
	const host = REGIONAL_HOSTS.get(instance.split("-")[1]) ?? DEFAULT_HOST

	const res = await fetch(`${host}/api/v1/instance/${instance}/locales`, {
		headers: { Authorization: `Bearer ${token}` },
		redirect: "error",
		cache: "no-store"
	})
	if (!res.ok) throw new Error("The token does not open this instance")

	return { host, token, guid: instance }
}
```

Call it first in every route, and answer 401 or 403 when it throws. It proves access to the
instance, not a role. If an action is for admins only, check the user's permissions on the
server too; [`hasPermission`](api-reference.md#haspermission) in the iframe is for the UI only.

When a route takes a record ID, also check that the record belongs to the verified guid.

## Fetching URLs you didn't choose

Preview URLs, image URLs, sitemaps, store URLs and connection strings can all name a host
the caller picked. If your server fetches them, it can be made to request internal addresses
or act as an open proxy.

- Verify the caller first.
- If the service has known hosts, allow only those. Match the whole host name, or a suffix
  that starts with a dot. This includes a region or account name you put into a host name.
- Otherwise allow only `http` and `https`, resolve the name, and refuse private, loopback,
  link-local and other reserved addresses, in IPv4 and IPv6.
- Follow redirects yourself (`redirect: "manual"`) and repeat the check on **every** hop.
- Limit time, size and content type, and return a generic error rather than the upstream one.

A DNS answer can change between your check and the request. If your server can reach a private
network, connect to the address you checked, or block private ranges at the network level.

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

- [ ] Every route that touches an instance verifies the token against the guid first
- [ ] No Management API host, or `baseUrl`, comes from a request
- [ ] Records are checked against the verified guid
- [ ] Every fetch of an outside URL is checked, on every redirect
- [ ] OAuth redirects are on an exact list, and `state` is tied to the browser
- [ ] No secrets in URLs, logs or source
- [ ] No server-held key is usable without the instance check
- [ ] No cache is shared between customers
- [ ] Tests cover a made-up host, a valid token for a different instance, and a redirect to a private address
