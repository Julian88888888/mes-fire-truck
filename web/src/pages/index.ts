import type { ComponentType } from "react"

import type { PageProps } from "@/types"

import { AccountingPage } from "./accounting"
import { AssignmentsPage } from "./assignments"
import { ExecutorPage } from "./executor"
import { HomePage } from "./home"
import { OperationsPage } from "./operations"
import { OperatorPage } from "./operator"
import { OrdersPage } from "./orders"
import { OverviewPage } from "./overview"
import { PartsImportPage } from "./parts-import"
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
  "parts-import": PartsImportPage,
  orders: OrdersPage,
  operator: OperatorPage,
  accounting: AccountingPage,
  overview: OverviewPage,
}
