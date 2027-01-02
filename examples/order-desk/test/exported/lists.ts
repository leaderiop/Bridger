// A file that puts together what others define, and imports nothing of the core itself.
import { broker, Carriers, CarrierV1, Extension, family, generation, JudgeV1, manifest, Pages, registry } from "./keys.ts"
import { contract, extension, host, implementation, optional, owner, plain, point, proposal, proposals, provider, service } from "./plugins.ts"

export const plugins = [plain, host, service, contract, provider, point, optional, implementation, extension, owner, proposal, proposals] as const
export const keys = [CarrierV1, JudgeV1, Carriers, Pages, Extension] as const
export const made = [registry, broker, family, generation, manifest] as const
