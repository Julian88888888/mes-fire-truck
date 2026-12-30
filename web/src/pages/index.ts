import type { ComponentType } from "react"

import type { PageProps } from "@/types"

import { AccountingPage } from "./accounting"
import { AssignmentsPage } from "./assignments"
import { ExecutorPage } from "./executor"
import { GuidePage } from "./guide"
import { HomePage } from "./home"
import { OperationsPage } from "./operations"
import { OperatorPage } from "./operator"
import { OrdersPage } from "./orders"
import { OverviewPage } from "./overview"
import { PartsImportPage } from "./parts-import"
import { PartsPage } from "./parts"
import { PeoplePage } from "./people"
import { ProfessionsPage } from "./professions"
import { ProjectsPage } from "./projects"
import { SectionsPage } from "./sections"
import { StopsPage } from "./stops"
import { TimesheetPage } from "./timesheet"

export const pageComponents: Record<string, ComponentType<PageProps>> = {
  admin: HomePage,
  manager: HomePage,
  technologist: HomePage,
  mechanic: StopsPage,
  stops: StopsPage,
  storekeeper: HomePage,
  executor: ExecutorPage,
  guide: GuidePage,
  people: PeoplePage,
  professions: ProfessionsPage,
  sections: SectionsPage,
  operations: OperationsPage,
  assignments: AssignmentsPage,
  parts: PartsPage,
  "parts-import": PartsImportPage,
  orders: OrdersPage,
  projects: ProjectsPage,
  operator: OperatorPage,
  accounting: AccountingPage,
  overview: OverviewPage,
  timesheet: TimesheetPage,
}
