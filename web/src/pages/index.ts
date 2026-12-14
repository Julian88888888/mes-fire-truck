import type { ComponentType } from "react"

import type { PageProps } from "@/types"

import { DistributionPage } from "./distribution"
import { EmptyPage } from "./empty"
import { ExecutorPage } from "./executor"
import { OperationsPage } from "./operations"
import { PeoplePage } from "./people"

export const pageComponents: Record<string, ComponentType<PageProps>> = {
  people: PeoplePage,
  operations: OperationsPage,
  distribution: DistributionPage,
  technologist: EmptyPage,
  executor: ExecutorPage,
}
