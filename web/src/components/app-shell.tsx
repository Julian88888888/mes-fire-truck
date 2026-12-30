import type { ReactNode } from "react"
import { Link } from "react-router-dom"
import {
  BookOpen,
  Box,
  CalendarDays,
  CircleQuestionMark,
  ClipboardList,
  Factory,
  FolderKanban,
  IdCard,
  LayoutDashboard,
  LogOut,
  OctagonPause,
  UserCog,
  Users,
  Upload,
  Warehouse,
  Wrench,
  type LucideIcon,
} from "lucide-react"

import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Separator } from "@/components/ui/separator"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { AppPage, Person } from "@/types"

const pageIcons: Record<string, LucideIcon> = {
  admin: LayoutDashboard,
  manager: LayoutDashboard,
  technologist: LayoutDashboard,
  executor: ClipboardList,
  guide: CircleQuestionMark,
  mechanic: OctagonPause,
  stops: OctagonPause,
  storekeeper: LayoutDashboard,
  people: Users,
  professions: IdCard,
  sections: Warehouse,
  operations: Wrench,
  assignments: UserCog,
  parts: Box,
  orders: ClipboardList,
  projects: FolderKanban,
  operator: ClipboardList,
  accounting: BookOpen,
  overview: LayoutDashboard,
  timesheet: CalendarDays,
  "parts-import": Upload,
}

function personLabel(person: Person) {
  return [person.surname, person.name].filter(Boolean).join(" ")
}

function initials(person: Person) {
  const parts = [person.surname, person.name].filter(Boolean)
  return parts
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase()
}

export function AppShell({
  pages,
  page,
  me,
  onLogout,
  children,
}: {
  pages: AppPage[]
  page: AppPage
  me: Person
  onLogout: () => void
  children: ReactNode
}) {
  const name = personLabel(me)

  return (
    <TooltipProvider>
      <SidebarProvider>
        <Sidebar collapsible="icon">
          <SidebarHeader>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton size="lg" asChild tooltip="MES">
                  <Link to={pages[0]?.path ?? "/"}>
                    <div className="bg-sidebar-primary text-sidebar-primary-foreground flex aspect-square size-8 items-center justify-center rounded-lg">
                      <Factory className="size-4" />
                    </div>
                    <div className="grid flex-1 text-left text-sm leading-tight">
                      <span className="truncate font-medium">MES</span>
                      <span className="text-muted-foreground truncate text-xs">{me.role_name}</span>
                    </div>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarHeader>
          <SidebarContent>
            <SidebarGroup>
              <SidebarGroupLabel>Меню</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu aria-label="Меню">
                  {pages.map((item) => {
                    const Icon = pageIcons[item.id] ?? LayoutDashboard
                    return (
                      <SidebarMenuItem key={item.path}>
                        <SidebarMenuButton
                          asChild
                          isActive={item.path === page.path}
                          tooltip={item.title}
                        >
                          <Link to={item.path}>
                            <Icon />
                            <span>{item.title}</span>
                          </Link>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    )
                  })}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </SidebarContent>
          <SidebarFooter>
            <SidebarMenu>
              <SidebarMenuItem>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <SidebarMenuButton
                      size="lg"
                      className="data-open:bg-sidebar-accent data-open:text-sidebar-accent-foreground"
                      tooltip={name}
                    >
                      <Avatar size="sm">
                        <AvatarFallback>{initials(me)}</AvatarFallback>
                      </Avatar>
                      <div className="grid flex-1 text-left text-sm leading-tight">
                        <span className="truncate font-medium">{name}</span>
                        <span className="text-muted-foreground truncate text-xs">
                          {me.employee_code}
                        </span>
                      </div>
                    </SidebarMenuButton>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent className="w-56" side="top" align="start">
                    <DropdownMenuLabel className="font-normal">
                      <div className="flex flex-col gap-1">
                        <span className="text-sm font-medium">{name}</span>
                        <span className="text-muted-foreground text-xs">{me.role_name}</span>
                      </div>
                    </DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={onLogout}>
                      <LogOut />
                      Вийти
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarFooter>
          <SidebarRail />
        </Sidebar>
        <SidebarInset>
          <header className="bg-background sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b px-4">
            <SidebarTrigger className="-ml-1" />
            <Separator orientation="vertical" className="mr-2 data-[orientation=vertical]:h-4" />
            <div className="flex flex-1 items-center justify-between gap-4">
              <p className="truncate text-sm font-medium">{page.title}</p>
              <div className="flex items-center gap-2 md:hidden">
                <span className="text-muted-foreground truncate text-sm">{name}</span>
                <Button type="button" variant="outline" size="sm" onClick={onLogout}>
                  Вийти
                </Button>
              </div>
            </div>
          </header>
          {children}
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  )
}
