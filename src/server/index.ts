/**
 * `@agility/app-sdk/server`: checks for an app's own server.
 *
 * Node.js only. Imports nothing from React or the browser SDK, and the browser entry
 * (`@agility/app-sdk`) imports nothing from here.
 */

export {
	MANAGEMENT_API_HOSTS,
	INSTANCE_GUID_HEADER,
	managementApiHostForGuid,
	normalizeInstanceGuid,
	verifyInstanceAccess,
	readAccessCredentials,
	verifyRequestAccess,
	accessDeniedResponse
} from "./instanceAccess"
export type {
	InstanceAccessGranted,
	InstanceAccessDenied,
	InstanceAccessResult,
	VerifyInstanceAccessOptions,
	AccessCredentials,
	RequestLike
} from "./instanceAccess"

export { safeFetch, SafeFetchError } from "./safeFetch"
export type { SafeFetchInit, SafeFetchErrorCode, LookupFunction } from "./safeFetch"

export { isPublicAddress } from "./address"
