import type { ComponentType } from "react"

import type { PageProps } from "@/types"

import { AssignmentsPage } from "./assignments"
import { ExecutorPage } from "./executor"
import { HomePage } from "./home"
import { OperationsPage } from "./operations"
import { PartsPage } from "./parts"
import { PeoplePage } from "./people"

export const pageComponents: Record<string, ComponentType<PageProps>> = {
  admin: HomePage,
  manager: HomePage,
  technologist: HomePage,
  executor: ExecutorPage,
  people: PeoplePage,
  operations: OperationsPage,
  assignments: AssignmentsPage,
  parts: PartsPage,
}
