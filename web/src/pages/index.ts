import type { ComponentType } from "react"

import type { PageProps } from "@/types"

import { EmptyPage } from "./empty"
import { PeoplePage } from "./people"

export const pageComponents: Record<string, ComponentType<PageProps>> = {
  people: PeoplePage,
  manager: EmptyPage,
  technologist: EmptyPage,
  executor: EmptyPage,
}
