import { IAppEventParam } from "../types"
import { isFromHost } from "./hostOrigins"
import { getOperation } from "./operationAccess"

export const operationDispatcher = (event: MessageEvent) => {

	// only Content Manager, the page that frames the app, can answer an operation
	if (!isFromHost(event)) return

	const { data } = event as { data: IAppEventParam<any> | null }
	if (!data || typeof data !== "object") return

	const operationID = data.operationID
	//if we don't have an operationID, then we don't need to do anything
	if (!operationID) return

	const operation = getOperation(operationID)

	if (operation) {
		operation.next(data.arg || data?.error)
	}

}
