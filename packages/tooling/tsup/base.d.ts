import { Options } from "tsup"

export interface TsupConfigOptions extends Omit<
  Partial<Options>,
  "banner" | "external"
> {
  banner?: string
  external?: string[]
}

export function createTsupConfig(options?: TsupConfigOptions): Options

export default createTsupConfig()
