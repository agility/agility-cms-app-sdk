import { IAppEventParam } from "../types"
import { getHostTargetOrigins, warnNoHost } from "./hostOrigins"

/**
 * Sends a message to Content Manager, the page that frames the app.
 *
 * The message is addressed to Content Manager's origin, never to "*", so the browser delivers
 * it only when the parent really is Content Manager (see hostOrigins.ts).  When the parent is
 * some other page, nothing is sent.
 */
export const invokeAppMethod = <T>(param: IAppEventParam<T>) => {
  const targetOrigins = getHostTargetOrigins()
  if (targetOrigins.length === 0) {
    warnNoHost()
    return
  }
  targetOrigins.forEach((targetOrigin) => {
    window.parent.postMessage(param, targetOrigin)
  })
}
