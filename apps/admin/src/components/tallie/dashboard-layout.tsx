import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetTitle, SheetDescription, SheetTrigger } from '@/components/ui/sheet';
import { environmentLabel } from '@/lib/environment';
import { cn } from '@/lib/utils';
import { useTheme } from './theme-provider';
import { BadgeCheck, ChevronLeft, ChevronRight, CircleQuestionMark, ClipboardList, House, LogOut, Moon, Receipt, RefreshCcw, Search, Sun, TextAlignStart, Users, Wallet } from 'lucide-react';

export const sections = {
  'tong-quan': { title: 'Tổng quan', icon: House },
  'tho': { title: 'Thợ', icon: Users },
  'duyet-ho-so': { title: 'Duyệt hồ sơ thợ', icon: BadgeCheck },
  'rut-tien': { title: 'Rút tiền', icon: Wallet },
  'ho-tro': { title: 'Hỗ trợ', icon: CircleQuestionMark },
  'quy-trinh': { title: 'Quy trình dịch vụ', icon: ClipboardList },
  'hoa-hong': { title: 'Hoa hồng', icon: Receipt },
};

export type Section = keyof typeof sections;
const groups = [
  { label: 'Vận hành', routes: ['tong-quan', 'tho', 'duyet-ho-so', 'ho-tro', 'quy-trinh'] },
  { label: 'Tài chính', routes: ['rut-tien', 'hoa-hong'] },
] satisfies { label: string; routes: Section[] }[];

const menuButton = 'admin-nav-item admin-feedback flex h-11 w-full items-center gap-2.5 rounded-lg px-3 text-left text-sidebar-foreground hover:bg-sidebar-accent [&>svg]:size-5 [&>svg]:shrink-0 [&>svg]:stroke-[1.7]';

function Sidebar({ section, collapsed, toggle, close, signOut, financeOnly }: {
  section: Section; collapsed: boolean; toggle?: () => void; close?: () => void; signOut: () => void;
  financeOnly: boolean;
}) {
  const { resolvedTheme, setTheme } = useTheme();
  const label = environmentLabel(process.env.NEXT_PUBLIC_ADMIN_TARGET);
  const width = collapsed && 'justify-center px-0';
  const CollapseIcon = collapsed ? ChevronRight : ChevronLeft;
  const ThemeIcon = resolvedTheme === 'dark' ? Sun : Moon;
  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className={cn('flex h-16 shrink-0 items-center justify-between gap-4.75 border-b border-sidebar-border px-4 md:h-20', collapsed && 'justify-center px-0')}>
        {!collapsed && <span className="admin-wordmark truncate">NestScout</span>}
        {toggle && <Button variant="secondary" size="icon" className="size-9.5 rounded-lg" onClick={toggle} aria-label={collapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'} aria-expanded={!collapsed}><CollapseIcon className="size-5" strokeWidth={1.8} aria-hidden /></Button>}
      </div>
      {label && !collapsed && <p className="border-b border-sidebar-border px-4 py-2 text-sm font-semibold">{label}</p>}
      <nav aria-label="Điều hướng Admin" className="flex flex-1 flex-col gap-4 overflow-y-auto px-3 py-4">
        {groups.filter(group => !financeOnly || group.routes.some(route => route === 'hoa-hong')).map(group => (
          <div key={group.label} className="grid gap-2">
            {!collapsed && <p className="admin-caption px-3 py-1 font-medium text-muted-foreground">{group.label}</p>}
            <ul className="grid gap-2">
              {group.routes.map(route => {
                const { title, icon: Icon } = sections[route];
                return <li key={route}><a className={cn(menuButton, width)} href={'#' + route} aria-current={section === route ? 'page' : undefined} title={collapsed ? title : undefined} aria-label={title} onClick={close}><Icon aria-hidden />{!collapsed && <span>{title}</span>}</a></li>;
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="grid gap-2 border-t border-sidebar-border px-3 py-3">
        <button type="button" className={cn(menuButton, width)} aria-label="Đổi giao diện" aria-pressed={resolvedTheme === 'dark'} title="Đổi giao diện" onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}><ThemeIcon aria-hidden />{!collapsed && <span>{resolvedTheme === 'dark' ? 'Giao diện sáng' : 'Giao diện tối'}</span>}</button>
        <button type="button" className={cn(menuButton, width)} aria-label="Đăng xuất" title="Đăng xuất" onClick={signOut}><LogOut aria-hidden />{!collapsed && <span>Đăng xuất</span>}</button>
      </div>
    </div>
  );
}

export function DashboardLayout({ children, section, reload, signOut, searchWorkers, accountSettings, financeOnly = false }: {
  children: ReactNode; section: Section; reload: () => void; signOut: () => void; searchWorkers?: (search: string) => void;
  accountSettings: ReactNode;
  financeOnly?: boolean;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  function submitWorkerSearch(form: HTMLFormElement) {
    searchWorkers?.(String(new FormData(form).get('search')).trim());
    setMobileSearchOpen(false);
  }

  return (
    <div className="tallie-dashboard flex h-svh overflow-hidden bg-background text-foreground no-scrollbar">
      <aside data-collapsed={collapsed} className={cn('admin-sidebar hidden shrink-0 min-[769px]:block', collapsed ? 'w-17' : 'w-[18.125rem]')}>
        <Sidebar section={section} collapsed={collapsed} toggle={() => setCollapsed(value => !value)} signOut={signOut} financeOnly={financeOnly} />
      </aside>
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b px-4 md:h-20 md:px-8">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="min-[769px]:hidden">
              <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
                <SheetTrigger asChild><Button variant="outline" size="icon" aria-label="Mở điều hướng"><TextAlignStart aria-hidden /></Button></SheetTrigger>
                <SheetContent side="left" className="w-[min(18.125rem,85vw)] gap-0 border-0 p-0" showCloseButton={false}>
                  <SheetTitle className="sr-only">Điều hướng Admin</SheetTitle>
                  <SheetDescription className="sr-only">Chọn một mục để mở.</SheetDescription>
                  <Sidebar section={section} collapsed={false} close={() => setMobileOpen(false)} signOut={signOut} financeOnly={financeOnly} />
                </SheetContent>
              </Sheet>
            </div>
            {searchWorkers ? <div className="hidden w-full max-w-[26.25rem] sm:block"><WorkerSearch submit={submitWorkerSearch} /></div> : null}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {searchWorkers ? <div className="sm:hidden">
              <Sheet open={mobileSearchOpen} onOpenChange={setMobileSearchOpen}>
                <SheetTrigger asChild><Button variant="outline" size="icon" aria-label="Mở tìm thợ"><Search aria-hidden /></Button></SheetTrigger>
                <SheetContent side="top" className="gap-3 px-4 pb-5 pt-4">
                  <SheetTitle>Tìm thợ</SheetTitle>
                  <SheetDescription className="sr-only">Nhập tên, mã thợ, nghề hoặc khu vực.</SheetDescription>
                  <WorkerSearch submit={submitWorkerSearch} />
                </SheetContent>
              </Sheet>
            </div> : null}
            <Button variant="outline" size="icon" onClick={reload} aria-label="Tải lại dữ liệu" title="Tải lại dữ liệu"><RefreshCcw aria-hidden /></Button>
            {accountSettings}
          </div>
        </header>
        <div className="flex-1 overflow-y-auto">{children}</div>
      </main>
    </div>
  );
}

function WorkerSearch({ submit }: { submit: (form: HTMLFormElement) => void }) {
  return <form role="search" className="flex h-11 w-full min-w-0 items-center gap-1 rounded-(--search-radius) bg-(--search-surface) px-2.5" onSubmit={event => { event.preventDefault(); submit(event.currentTarget); }}>
    <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    <Input name="search" type="search" maxLength={80} aria-label="Tìm theo tên, mã thợ, nghề hoặc khu vực" placeholder="Tìm thợ" className="h-9 min-w-0 flex-1 border-0 bg-transparent px-1 shadow-none focus-visible:outline-hidden dark:bg-transparent" />
    <Button type="submit" variant="ghost" size="sm" className="h-6 shrink-0 rounded-(--pill-radius) bg-card px-2 text-xs">Tìm</Button>
  </form>;
}
